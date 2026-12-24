import {Enum} from '../constants';

export const MEETING_KEY = {
  CONVERSATION_URL: 'conversationUrl',
  SIP_URI: 'sipUri',
  LOCUS_URL: 'locusUrl',
  MEETINGNUMBER: 'meetingNumber',
  CORRELATION_ID: 'correlationId',
} as const;

export type MEETING_KEY = Enum<typeof MEETING_KEY>;

// finer grained status for registration steps
export type MeetingRegistrationStatus = {
  fetchWebexSite: boolean;
  getGeoHint: boolean;
  startReachability: boolean;
  deviceRegister: boolean;
  mercuryConnect: boolean;
  checkH264Support: boolean;
};

export enum SitePreferenceSelectOption {
  SCHEDULING = 'scheduling',
}

export type FetchSitePreferencesMeViaSiteOptions = {
  siteUrl?: string;
  siteName?: string;
  selectOptions?: SitePreferenceSelectOption[];
};

export const DEFAULT_SITE_PREFERENCE_SELECT_OPTIONS = [SitePreferenceSelectOption.SCHEDULING];

export type SitePreferencesResponse = {
  scheduling?: {
    supportScheduleWebinar?: boolean;
    webinarWebLink?: string;
  };
};

export type ScheduleInstantMeetingResponse = {
  meetingJoinUrl?: string;
  sipUri?: string;
};
