const normalizeName = (name) => String(name || "").trim().replace(/\s+/g, " ");
const normalizePhone = (contact) => String(contact || "").replace(/\D/g, "").slice(-10);

// Formats older rows may have been saved in. Exact values let the database use its index.
const phoneVariants = (phone) => [phone, `+91${phone}`, `91${phone}`, `0${phone}`, `+91 ${phone}`, `${phone.slice(0, 5)} ${phone.slice(5)}`];

const samePerson = (a, b) => normalizeName(a).toLowerCase() === normalizeName(b).toLowerCase();

module.exports = { normalizeName, normalizePhone, phoneVariants, samePerson };