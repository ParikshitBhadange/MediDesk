import { useState } from "react";
import { Input } from "@/components/ui/input";

export const OPTIONS = {
  dosage: [
    ["Tablets & capsules", [["1 tab", "1 tablet"], ["1/2 tab", "Half tablet"], ["2 tabs", "2 tablets"], ["1 cap", "1 capsule"]]],
    ["Syrup / suspension", [["5 ml", "1 teaspoon"], ["10 ml", "2 teaspoons"]]],
    ["Drops & inhaler", [["2 drops", "Eye / ear / nasal"], ["1 puff"], ["2 puffs"]]],
    ["Other", [["1 sachet", "Powder / ORS"], ["Apply locally", "Ointment / cream / lotion"], ["1 inj", "Injection"]]],
  ],
  frequency: [
    ["Daily", [["Morning", "1-0-0"], ["Night", "0-0-1"], ["Morning & Night", "1-0-1"], ["Morning, Afternoon & Night", "1-1-1"], ["Four times daily"]]],
    ["Less often", [["Every other day"], ["Weekly"]]],
  ],
  duration: [
    ["Short course", [["3 days"], ["5 days"], ["7 days", "1 week"]]],
    ["Longer course", [["14 days", "2 weeks"], ["15 days"], ["30 days", "1 month"]]],
    ["Open-ended", [["Until symptoms resolve"], ["Continuous / Long-term"]]],
  ],
  instructions: [
    ["Food & timing", [["After food"], ["Before food"], ["Empty stomach"], ["At bedtime"]]],
    ["Special", [["With warm water"], ["As needed for fever/pain"], ["External use only"]]],
  ],
};

// Pick from the grouped list, or type anything else.
export default function PrescriptionCombo({ field, placeholder, value, onChange }) {
  const [open, setOpen] = useState(false);
  const all = OPTIONS[field];
  const typed = value.trim().toLowerCase();
  const exact = all.some(([, items]) => items.some(([v]) => v.toLowerCase() === typed));
  const groups = all
    .map(([title, items]) => [title, items.filter(([v, hint = ""]) => !typed || exact || `${v} ${hint}`.toLowerCase().includes(typed))])
    .filter(([, items]) => items.length);

  return (
    <div className="relative">
      <Input
        placeholder={`${placeholder} ▾`}
        aria-label={placeholder}
        autoComplete="off"
        value={value}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => (e.key === "Escape" || e.key === "Tab") && setOpen(false)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
      />
      {open && groups.length > 0 && (
        <div className="absolute left-0 z-30 mt-1 max-h-64 w-60 overflow-y-auto rounded-md border bg-background shadow-lg">
          {groups.map(([title, items]) => (
            <div key={title}>
              <p className="px-3 pt-2 pb-1 text-xs font-semibold uppercase text-muted-foreground">{title}</p>
              {items.map(([v, hint]) => (
                <button
                  type="button"
                  key={v}
                  className="flex w-full justify-between gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onChange(v);
                    setOpen(false);
                  }}
                >
                  <span>{v}</span>
                  {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}