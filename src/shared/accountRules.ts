// The sign-up rules, the same in every portfolio app.

export const MAX_USERNAME_LENGTH = 20;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
export const USERNAME_RULE = `Usernames are 3-${MAX_USERNAME_LENGTH} letters, numbers, _ or -.`;
export const PASSWORD_RULE = `Passwords are ${MIN_PASSWORD_LENGTH}-${MAX_PASSWORD_LENGTH} characters with at least one symbol, such as ! or ?`;
