/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

type Listener = (event: unknown) => void;

/** What `respond()` sets; every field has a browser-like default. */
export interface FakeResponse {
  status?: number;
  statusText?: string;
  response?: unknown;
  responseText?: string;
  headers?: string;
}

// Instance fields are declared through interface merging, which emits no code, so the fakes keep
// exactly the own properties their constructors and methods assign: Axios's XHR adapter branches on
// `'onloadend' in request`, and an emitted field would add such properties as undefined.
// eslint-disable-next-line no-use-before-define
interface FakeEventTarget {
  listeners: Record<string, Listener[]>;
}

/**
 * Minimal event target: records listeners and replays events to them.
 */
class FakeEventTarget {
  /**
   * @returns {FakeEventTarget}
   */
  constructor() {
    this.listeners = {};
  }

  /**
   * @param {string} type
   * @param {Function} listener
   * @returns {undefined}
   */
  addEventListener(type: string, listener: Listener) {
    this.listeners[type] = (this.listeners[type] || []).concat(listener);
  }

  /**
   * @param {string} type
   * @param {Function} listener
   * @returns {undefined}
   */
  removeEventListener(type: string, listener: Listener) {
    this.listeners[type] = (this.listeners[type] || []).filter((item) => item !== listener);
  }

  /**
   * @param {string} type
   * @param {Object} event
   * @returns {undefined}
   */
  dispatch(type: string, event: unknown) {
    (this.listeners[type] || []).forEach((listener) => listener(event));
  }
}

// eslint-disable-next-line no-use-before-define
interface FakeXMLHttpRequest {
  upload: FakeEventTarget;
  requestHeaders: Record<string, string>;
  readyState: number;
  sent: boolean;
  timeout: number;
  openArgs?: unknown[];
  sentBody?: unknown;
  abortReason?: unknown;
  timer?: ReturnType<typeof setTimeout>;
  status?: number;
  statusText?: string;
  response?: unknown;
  responseText?: string;
  rawResponseHeaders?: string;
  // Set by Axios's XHR adapter.
  withCredentials?: boolean;
  responseType?: string;
  // Handlers Axios's XHR adapter assigns.
  onload?: (() => void) | null;
  onloadend: ((event: {type: string; target: FakeXMLHttpRequest}) => void) | null;
  onerror: (event: unknown) => void;
  ontimeout: () => void;
}

/**
 * A recording stand-in for `XMLHttpRequest` at the lower boundary of the browser transport. W02
 * used it under the XHR fork; since W06 it sits under Axios's XHR adapter. It does not model
 * browser networking, CORS, or cookies; the real-browser harness covers those.
 */
class FakeXMLHttpRequest extends FakeEventTarget {
  static instances: FakeXMLHttpRequest[] = [];

  /**
   * @returns {FakeXMLHttpRequest}
   */
  constructor() {
    super();
    this.upload = new FakeEventTarget();
    this.requestHeaders = {};
    this.readyState = 0;
    this.sent = false;
    this.timeout = 0;
    // Present, like a browser's, so Axios uses onloadend rather than onreadystatechange.
    this.onloadend = null;
    FakeXMLHttpRequest.instances.push(this);
  }

  /**
   * @param {...any} args
   * @returns {undefined}
   */
  open(...args: unknown[]) {
    this.openArgs = args;
  }

  /**
   * @param {string} name
   * @param {string} value
   * @returns {undefined}
   */
  setRequestHeader(name: string, value: string) {
    this.requestHeaders[name] = value;
  }

  /**
   * Records the body and arms the native timeout the way a browser does.
   * @param {any} body
   * @returns {undefined}
   */
  send(body: unknown) {
    this.sent = true;
    this.sentBody = body;

    if (this.timeout > 0) {
      this.timer = setTimeout(() => {
        this.readyState = 4;
        this.status = 0;
        this.ontimeout();
      }, this.timeout);
    }
  }

  /**
   * @param {any} reason
   * @returns {undefined}
   */
  abort(reason?: unknown) {
    this.abortReason = reason;
    clearTimeout(this.timer);
  }

  /**
   * @returns {string}
   */
  getAllResponseHeaders() {
    return this.rawResponseHeaders || '';
  }

  /**
   * Completes the request the way a browser does: sets the response fields, then fires `load`
   * and `loadend`.
   * @param {Object} response
   * @returns {undefined}
   */
  respond({status = 200, statusText = 'OK', response, responseText, headers = ''}: FakeResponse) {
    clearTimeout(this.timer);
    this.status = status;
    this.statusText = statusText;
    this.response = response;
    this.responseText = responseText;
    this.rawResponseHeaders = headers;
    this.readyState = 4;

    if (this.onload) {
      this.onload();
    }
    if (this.onloadend) {
      this.onloadend({type: 'loadend', target: this});
    }
  }

  /**
   * Fails the request the way a browser does on a network or CORS error.
   * @param {Object} event
   * @returns {undefined}
   */
  fail(event?: unknown) {
    clearTimeout(this.timer);
    this.status = 0;
    this.readyState = 4;
    this.onerror(event);
    if (this.onloadend) {
      this.onloadend({type: 'loadend', target: this});
    }
  }

  /**
   * @returns {FakeXMLHttpRequest}
   */
  static last() {
    return FakeXMLHttpRequest.instances[FakeXMLHttpRequest.instances.length - 1];
  }
}

export default FakeXMLHttpRequest;
