/** Chat is not a contact-entry channel. Keep receiving addresses out of model context and transcripts. */
export function redactAgentContacts(text: string) {
  return text
    .replace(
      /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
      '[email]'
    )
    .replace(/\+\d(?:[\d ()-]{6,}\d)/g, '[phone]')
    .replace(/\b(?:65[ -]?)?[689]\d{3}[ -]\d{4}\b/g, '[phone]')
    .replace(/\b[1-9]\d{7,14}\b/g, '[phone]');
}
