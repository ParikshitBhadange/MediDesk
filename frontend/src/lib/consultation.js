// Old records kept cause, disease and symptoms apart; show them as one text.
export function clinicalText(c) {
  const parts = [c?.disease, c?.cause, c?.symptoms].map((v) => (v || "").trim()).filter(Boolean);
  return [...new Set(parts)].join("; ");
}