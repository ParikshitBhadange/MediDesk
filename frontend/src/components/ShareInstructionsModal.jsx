import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

export const HOSPITAL = import.meta.env.VITE_HOSPITAL_NAME || "MediDesk Hospital";

// Fixed phrases (have a native speaker check them). Unrecognised text is sent as typed.
const LANG = {
  en: { label: "English", hello: "Hello", meds: "Your medicines", next: "Next visit", od: "once a day", bd: "twice a day", tds: "three times a day", sos: "only when needed", after: "after food", before: "before food" },
  hi: { label: "हिन्दी", hello: "नमस्ते", meds: "आपकी दवाइयाँ", next: "अगली मुलाक़ात", od: "दिन में एक बार", bd: "दिन में दो बार", tds: "दिन में तीन बार", sos: "ज़रूरत होने पर ही", after: "खाने के बाद", before: "खाने से पहले" },
  mr: { label: "मराठी", hello: "नमस्कार", meds: "तुमची औषधे", next: "पुढची भेट", od: "दिवसातून एकदा", bd: "दिवसातून दोन वेळा", tds: "दिवसातून तीन वेळा", sos: "गरज असेल तेव्हाच", after: "जेवणानंतर", before: "जेवणापूर्वी" },
};
// Translates dosing words only; numbers and unknown words stay as typed.
const WORDS = [
  ["as needed for fever/pain", "बुखार या दर्द होने पर", "ताप किंवा वेदना असल्यास"],
  ["until symptoms resolve", "लक्षण ठीक होने तक", "लक्षणे बरी होईपर्यंत"],
  ["continuous / long-term", "लंबे समय तक लगातार", "दीर्घकाळ सतत"],
  ["external use only", "केवल बाहरी उपयोग के लिए", "फक्त बाह्य वापरासाठी"],
  ["empty stomach", "खाली पेट", "रिकाम्या पोटी"], ["with warm water", "गुनगुने पानी के साथ", "कोमट पाण्यासोबत"],
  ["apply locally", "प्रभावित जगह पर लगाएँ", "बाधित भागावर लावा"],
  ["every other day", "एक दिन छोड़कर", "एक दिवसाआड"], ["four times daily", "दिन में 4 बार", "दिवसातून 4 वेळा"],
  ["weekly", "हफ़्ते में एक बार", "आठवड्यातून एकदा"], ["puffs?", "पफ़", "पफ"], ["sachet", "पाउच", "पुडी"],
  ["cap", "कैप्सूल", "कॅप्सूल"], ["inj", "इंजेक्शन", "इंजेक्शन"], ["&", "और", "आणि"],
  ["after (food|meals?|lunch|dinner)", "खाने के बाद", "जेवणानंतर"],
  ["before (food|meals?|lunch|dinner)", "खाने से पहले", "जेवणापूर्वी"],
  ["once (a day|daily)|od|1-0-0", "दिन में 1 बार", "दिवसातून 1 वेळा"],
  ["twice( a day| daily)?|bd|bid|1-0-1", "दिन में 2 बार", "दिवसातून 2 वेळा"],
  ["thrice( a day| daily)?|tds|tid|1-1-1", "दिन में 3 बार", "दिवसातून 3 वेळा"],
  ["(\\d+) times? (a day|daily)", "दिन में $1 बार", "दिवसातून $1 वेळा"],
  ["at bedtime|hs", "सोते समय", "झोपताना"],
  ["sos|when needed", "ज़रूरत होने पर", "गरज असल्यास"],
  ["at night", "रात को", "रात्री"], ["in the morning|at morning", "सुबह", "सकाळी"],
  ["morning", "सुबह", "सकाळी"], ["afternoon", "दोपहर", "दुपारी"], ["evening", "शाम", "संध्याकाळी"],
  ["night", "रात", "रात्री"], ["daily", "रोज़", "दररोज"], ["days?", "दिन", "दिवस"],
  ["weeks?", "हफ़्ते", "आठवडे"], ["months?", "महीने", "महिने"], ["times?", "बार", "वेळा"],
  ["ml", "मि.ली.", "मि.ली."], ["mg", "मि.ग्रा.", "मि.ग्रॅ."], ["tablets?|tab", "गोली", "गोळी"],
  ["capsules?", "कैप्सूल", "कॅप्सूल"], ["drops?", "बूँद", "थेंब"], ["spoons?|tsp", "चम्मच", "चमचा"],
  ["water", "पानी", "पाणी"], ["with", "के साथ", "सोबत"], ["and", "और", "आणि"],
];

function translate(value, lang) {
  if (!value || lang === "en") return value || "";
  const col = lang === "hi" ? 1 : 2;
  return WORDS.reduce(
    (out, row) => out.replace(new RegExp(`(?<![a-z])(?:${row[0]})(?![a-z])`, "gi"), (...m) => {
      const n = m.slice(1).find((g) => /^\d+$/.test(g || ""));
      return row[col].replace("$1", n);
    }),
    value,
  );
}

function buildMessage(lang, { patient, doctorName, items, followUp }) {
  const t = LANG[lang];
  const say = (v) => translate(v, lang);
  const meds = items.map((p, i) => `${i + 1}. ${[p.medicine, say(p.dosage), say(p.frequency), say(p.duration), say(p.instructions)].filter(Boolean).join(" - ")}`);
  return [
    `*${HOSPITAL}*`,
    `${t.hello} ${patient.name},`,
    meds.length ? `${t.meds}:\n${meds.join("\n")}` : "",
    followUp ? `${t.next}: ${new Date(followUp).toLocaleString("en-IN")}` : "",
    `- Dr. ${doctorName.replace(/^dr\.?\s*/i, "")}`,
  ].filter(Boolean).join("\n\n");
}

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

// Draws the page on a canvas, so it does not depend on the app's CSS and Hindi/Marathi letters join correctly.
function drawPages(text, doctor) {
  const W = 1240, H = 1754, M = 100;
  const pages = [];
  let ctx, y;
  function newPage() {
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#111";
    ctx.textBaseline = "top";
    pages.push(canvas);
    y = M;
  }
  function line(str, size = 30, x = M, align = "left") {
    if (y + size > H - M) newPage();
    ctx.font = `${size}px sans-serif`;
    ctx.textAlign = align;
    ctx.fillText(str, x, y);
    y += size * 1.6;
  }

  newPage();
  line(HOSPITAL, 48, W / 2, "center");
  ctx.fillRect(M, y, W - 2 * M, 2);
  y += 40;
  const body = text.split("\n").slice(1).join("\n").replace(/\n- Dr\..*$/, "").replace(/\*/g, "").trim();
  for (const paragraph of body.split("\n")) {
    let row = "";
    ctx.font = "30px sans-serif";
    for (const word of paragraph.split(" ")) {
      const next = row ? `${row} ${word}` : word;
      if (row && ctx.measureText(next).width > W - 2 * M) {
        line(row);
        row = word;
      } else row = next;
    }
    line(row);
  }
  if (y > H - 320) newPage();
  ctx.fillRect(W - M - 400, H - 240, 400, 2);
  y = H - 220;
  line(`Dr. ${doctor}`, 30, W - M - 200, "center");
  line("Signature", 24, W - M - 200, "center");
  return pages;
}

async function makePdf(text, doctor) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  drawPages(text, doctor).forEach((canvas, i) => {
    if (i) pdf.addPage();
    pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, 210, 297);
  });
  return new window.File([pdf.output("blob")], "prescription.pdf", { type: "application/pdf" });
}

function download(file) {
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement("a"), { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ShareInstructionsModal({ onClose, ...data }) {
  const [lang, setLang] = useState("en");
  const [text, setText] = useState(() => buildMessage("en", data));
  const [file, setFile] = useState(null);
  const doctor = data.doctorName.replace(/^dr\.?\s*/i, "");

  function pick(next) {
    setLang(next);
    setText(buildMessage(next, data));
  }

  // Rebuild when medicines finish saving, so the PDF never misses one.
  const itemsKey = JSON.stringify(data.items.map((p) => [p.medicine, p.dosage, p.frequency, p.duration, p.instructions]));
  useEffect(() => {
    setText(buildMessage(lang, data));
  }, [itemsKey]);

  // The PDF is made in advance: browsers only allow sharing straight after a click.
  useEffect(() => {
    let stale = false;
    setFile(null);
    const timer = setTimeout(() => {
      makePdf(text, doctor)
        .then((pdf) => !stale && setFile(pdf))
        .catch(() => toast.error("Could not create the PDF"));
    }, 300);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [text, doctor]);

  async function sharePdf() {
    const fallback = () => {
      download(file);
      toast.info("Sharing is not available here, so the PDF was downloaded");
    };
    if (!navigator.canShare?.({ files: [file] })) return fallback();
    try {
      await navigator.share({ files: [file] });
    } catch (err) {
      if (err.name !== "AbortError") fallback(); // AbortError means the doctor cancelled
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
      <div role="dialog" aria-label="Share prescription" className="bg-background rounded-lg shadow-lg w-full max-w-lg max-h-full overflow-y-auto p-5 space-y-3">
        <h2 className="text-center font-semibold">{HOSPITAL}</h2>
        <div className="flex gap-2">
          {Object.entries(LANG).map(([key, v]) => (
            <Button key={key} size="sm" variant={key === lang ? "default" : "outline"} onClick={() => pick(key)}>{v.label}</Button>
          ))}
        </div>
        <Textarea rows={12} value={text} onChange={(e) => setText(e.target.value)} />
        <p className="text-right text-sm font-medium">Dr. {doctor}</p>
        <div className="flex justify-end flex-wrap gap-2">
          <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>
          <Button variant="outline" size="sm" disabled={!file} onClick={() => download(file)}>Download PDF</Button>
          <Button size="sm" disabled={!file} onClick={sharePdf}>Share</Button>
        </div>
      </div>
    </div>
  );
}