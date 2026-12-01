import {parse} from '@webex/ts-sdp';

import LoggerProxy from '../common/logs/logger-proxy';

export const FRAME_MARKING_EXTENSION_URI = 'http://protocols.cisco.com/framemarking';

/**
 * Advertises support for the Cisco frame marking RTP header extension in every video
 * media section of the given SDP. Sections that already declare the extension are left untouched.
 * If the SDP can't be parsed, it is returned unchanged.
 *
 * @param {string} sdp - SDP of the outgoing ROAP message
 * @returns {string} SDP including the frame marking extmap line
 */
export const addFrameMarkingExtension = (sdp: string): string => {
  try {
    const parsedSdp = parse(sdp);
    let modified = false;

    parsedSdp.avMedia
      .filter((mediaDescription) => mediaDescription.type === 'video')
      .forEach((mediaDescription) => {
        const alreadyPresent = Array.from(mediaDescription.extMaps.values()).some(
          (extMap) => extMap.uri === FRAME_MARKING_EXTENSION_URI
        );

        if (!alreadyPresent) {
          mediaDescription.addExtension({uri: FRAME_MARKING_EXTENSION_URI});
          modified = true;
        }
      });

    return modified ? parsedSdp.toString() : sdp;
  } catch (error) {
    LoggerProxy.logger.warn(
      `Media:frame-marking#addFrameMarkingExtension --> failed to add frame marking extension, sending SDP unchanged: ${error}`
    );

    return sdp;
  }
};
