import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { printHTML, shareOnWhatsApp } from "@/lib/export";

export const HOSPITAL = import.meta.env.VITE_HOSPITAL_NAME || "MediDesk Hospital";

// Fixed phrases (have a native speaker check them). Unrecognised text is sent as typed.
const LANG = {
  en: { label: "English", hello: "Hello", meds: "Your medicines", next: "Next visit", od: "once a day", bd: "twice a day", tds: "three times a day", sos: "only when needed", after: "after food", before: "before food" },
  hi: { label: "हिन्दी", hello: "नमस्ते", meds: "आपकी दवाइयाँ", next: "अगली मुलाक़ात", od: "दिन में एक बार", bd: "दिन में दो बार", tds: "दिन में तीन बार", sos: "ज़रूरत होने पर ही", after: "खाने के बाद", before: "खाने से पहले" },
  mr: { label: "मराठी", hello: "नमस्कार", meds: "तुमची औषधे", next: "पुढची भेट", od: "दिवसातून एकदा", bd: "दिवसातून दोन वेळा", tds: "दिवसातून तीन वेळा", sos: "गरज असेल तेव्हाच", after: "जेवणानंतर", before: "जेवणापूर्वी" },
};
const CODES = { od: "od", "once a day": "od", "1-0-0": "od", bd: "bd", bid: "bd", "twice a day": "bd", "1-0-1": "bd", tds: "tds", tid: "tds", "1-1-1": "tds", sos: "sos", "after food": "after", "before food": "before" };

function buildMessage(lang, { patient, doctorName, items, followUp }) {
  const t = LANG[lang];
  const say = (v) => (v ? t[CODES[v.trim().toLowerCase()]] || v : "");
  const meds = items.map((p, i) => `${i + 1}. ${[p.medicine, p.dosage, say(p.frequency), p.duration, say(p.instructions)].filter(Boolean).join(" - ")}`);
  return [
    `*${HOSPITAL}*`,
    `${t.hello} ${patient.name},`,
    meds.length ? `${t.meds}:\n${meds.join("\n")}` : "",
    followUp ? `${t.next}: ${new Date(followUp).toLocaleString("en-IN")}` : "",
    `- Dr. ${doctorName.replace(/^dr\.?\s*/i, "")}`,
  ].filter(Boolean).join("\n\n");
}

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

export default function ShareInstructionsModal({ onClose, ...data }) {
  const [lang, setLang] = useState("en");
  const [text, setText] = useState(() => buildMessage("en", data));
  const digits = (data.patient.contact || "").replace(/\D/g, "").replace(/^0/, "");
  const phone = digits.length === 10 ? `91${digits}` : digits;
  const doctor = data.doctorName.replace(/^dr\.?\s*/i, "");

  function pick(next) {
    setLang(next);
    setText(buildMessage(next, data));
  }

  function print() {
    const body = escapeHtml(text.split("\n").slice(1).join("\n").replace(/\n- Dr\..*$/, ""));
    printHTML(`<h1 style="text-align:center">${escapeHtml(HOSPITAL)}</h1><hr/>
      <p style="white-space:pre-wrap">${body}</p>
      <div style="margin:64px 0 0 auto;width:220px;text-align:center">
        <div style="border-top:1px solid #111;padding-top:6px">Dr. ${escapeHtml(doctor)}<br/><small>Signature</small></div>
      </div>`);
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div className="bg-background rounded-lg shadow-lg w-full max-w-lg p-5 space-y-3">
        <h2 className="text-center font-semibold">{HOSPITAL}</h2>
        <div className="flex gap-2">
          {Object.entries(LANG).map(([key, v]) => (
            <Button key={key} size="sm" variant={key === lang ? "default" : "outline"} onClick={() => pick(key)}>{v.label}</Button>
          ))}
        </div>
        <Textarea rows={12} value={text} onChange={(e) => setText(e.target.value)} />
        <p className="text-right text-sm font-medium">Dr. {doctor}</p>
        {!phone && <p className="text-sm text-destructive">This patient has no phone number.</p>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
          <Button variant="outline" size="sm" onClick={print}>Print with signature line</Button>
          <Button size="sm" disabled={!phone} onClick={() => { shareOnWhatsApp(text, phone); onClose(); }}>Approve and open WhatsApp</Button>
        </div>
      </div>
    </div>
  );
}