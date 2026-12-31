export type Invitee = {
  memberId: string;
  emailAddress: string;
  email: string;
  phoneNumber: string;
  roles: Array<string>;
  skipEmailValidation?: boolean;
  isInternalNumber?: boolean;
  inviteByEmail?: false;
};

export type EmailInvitee = {
  email: string;
  roles?: Array<string>;
  inviteByEmail: true;
};
