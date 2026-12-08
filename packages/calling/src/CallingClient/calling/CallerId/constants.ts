export const CALLER_ID_URI_SCHEME = /^(?:sips?|tel):/i;
export const CALLER_ID_QUOTED_NAME = /^\s*"(?:[^"\\]|\\.)*"/;
export const TEL_SCHEME = 'tel:';
export const MAX_CALLER_NAME_LENGTH = 256;
export const PHONE_DIGIT = /\d/;
// eslint-disable-next-line no-control-regex -- The display-name policy strips control characters.
export const CALLER_ID_CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g;
