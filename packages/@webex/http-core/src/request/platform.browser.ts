/*!
 * Copyright (c) 2015-2026 Cisco Systems, Inc. See LICENSE file.
 */

/* eslint-env browser */

/**
 * Browser half of the transport, swapped in for `platform.ts` by the package `browser` field.
 * Axios's XHR adapter carries the request; this module supplies FormData, credentials, native
 * progress events, and `rawRequest`.
 */

import type {AxiosProgressEvent} from 'axios';

import type {FormDataValue, ProgressInfo} from '../types';
import type {Platform} from './platform-types';

/** Methods whose upload progress is tracked. Listening on `xhr.upload` forces a CORS preflight. */
const UPLOAD_METHODS = ['PATCH', 'POST', 'PUT'];

/** Status Internet Explorer reported for 204 responses; the XHR fork mapped it, so this does too. */
const IE_NO_CONTENT = 1223;

/** A Blob that also carries the name it should be uploaded with. */
type NamedBlob = Blob & {name?: string; filename?: string};

/**
 * Converts ArrayBuffers to Blobs before uploading them.
 * @param {any} file
 * @returns {any}
 */
function ensureBlob(file: FormDataValue): FormDataValue {
  if (file instanceof ArrayBuffer) {
    const tagged = file as ArrayBuffer & {type?: string; filename?: string; name?: string};
    const blob: NamedBlob = tagged.type ? new Blob([file], {type: tagged.type}) : new Blob([file]);

    blob.filename = tagged.filename || tagged.name || 'untitled';

    return blob;
  }

  return file;
}

/**
 * Appends an item to a form. Converted ArrayBuffers keep their filename (CB-07).
 * @param {FormData} form
 * @param {string} key
 * @param {any} value
 * @returns {void}
 */
function append(form: FormData, key: string, value: FormDataValue | FormDataValue[]): void {
  if (Array.isArray(value)) {
    value.forEach((item) => append(form, key, item));

    return;
  }

  const part = ensureBlob(value) as NamedBlob;

  if (part.name) {
    part.filename = part.name;
    form.append(key, part, part.name);
  } else if (part.filename) {
    form.append(key, part, part.filename);
  } else {
    form.append(key, part as unknown as string);
  }
}

const platform: Platform = {
  label: 'XHR',
  timeoutCode: 'ETIMEDOUT',

  prepare() {},

  encodeBasicAuth(user, pass) {
    // btoa() throws for credentials outside Latin-1, as the XHR fork did.
    return btoa(`${user}:${pass}`);
  },

  isBinaryBody(body) {
    return body instanceof Blob || body instanceof ArrayBuffer;
  },

  toRequestData(body) {
    return body;
  },

  buildFormData(fields) {
    const form = new FormData();

    Object.keys(fields).forEach((key) => append(form, key, fields[key]));

    return form;
  },

  defaultHeaders() {
    return {};
  },

  responseType(options) {
    if (options.responseType === 'buffer') {
      return 'arraybuffer';
    }

    if (options.responseType === 'blob') {
      return 'blob';
    }

    // Axios leaves xhr.responseType unset for 'json' and hands over responseText, so
    // rawRequest.response stays text for callers that parse it (Calling voicemail).
    return 'json';
  },

  connection(options) {
    return {withCredentials: Boolean(options.withCredentials || options.jar)};
  },

  tracksUploadProgress(options) {
    return UPLOAD_METHODS.includes((options.method || '').toUpperCase());
  },

  progress(event: AxiosProgressEvent) {
    // The native ProgressEvent, which has the ProgressInfo shape.
    return event.event as ProgressInfo;
  },

  statusCode(status) {
    return status === IE_NO_CONTENT ? 204 : status;
  },

  async decodeBody(data, options, decodeText) {
    if (options.responseType === 'buffer' || options.responseType === 'blob') {
      return data;
    }

    return decodeText(data === undefined || data === null ? '' : String(data), options);
  },

  responseExtras(res) {
    return {rawRequest: res.request as XMLHttpRequest};
  },
};

export default platform;
