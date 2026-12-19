const singaporeDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Singapore' });
export const claimToday = (now = new Date()) => singaporeDate.format(now);
