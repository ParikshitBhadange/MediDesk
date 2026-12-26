import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { api, apiErrorMessage } from "@/lib/api";

const EMPTY = { name: "", email: "", password: "", role: "DOCTOR", specialty: "" };
const selectClass = "h-9 rounded-md border border-input bg-background px-2 text-sm";

function RoleSelect({ value, onChange }) {
  return (
    <select className={selectClass} value={value} onChange={(e) => onChange(e.target.value)} aria-label="Role">
      <option value="RECEPTIONIST">Receptionist</option>
      <option value="DOCTOR">Doctor</option>
      <option value="ADMIN">Admin</option>
    </select>
  );
}

export default function AdminStaffPanel({ onChanged }) {
  const [staff, setStaff] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const { data } = await api.get("/admin/staff");
      setStaff(data.data);
    } catch (err) {
      toast.error(apiErrorMessage(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function run(action, message) {
    setBusy(true);
    try {
      await action();
      toast.success(message);
      await load();
      onChanged?.();
      return true;
    } catch (err) {
      toast.error(apiErrorMessage(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addStaff() {
    if (await run(() => api.post("/admin/users", form), "Staff member added")) setForm(EMPTY);
  }

  function resetPassword(user) {
    const password = window.prompt(`New password for ${user.email} (8+ characters)`);
    if (password) run(() => api.patch(`/admin/users/${user.id}`, { password }), "Password changed");
  }

  function remove(user) {
    if (window.confirm(`Delete ${user.email}?`)) run(() => api.delete(`/admin/users/${user.id}`), "Deleted");
  }

  const field = (key, placeholder, type = "text") => (
    <Input className="w-44" type={type} placeholder={placeholder} autoComplete="new-password" value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
  );
  const q = query.trim().toLowerCase();
  const shown = staff.filter((s) => `${s.name} ${s.email} ${s.role} ${s.specialty ?? ""}`.toLowerCase().includes(q));

  return (
    <Card className="p-4 space-y-4">
      <div className="flex flex-wrap gap-2">
        {field("name", "Name")}
        {field("email", "Email", "email")}
        {field("password", "Password", "password")}
        {field("specialty", "Specialty (doctors)")}
        <RoleSelect value={form.role} onChange={(role) => setForm({ ...form, role })} />
        <Button size="sm" disabled={busy} onClick={addStaff}>Add staff</Button>
      </div>
      <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search staff by name, email or role…" />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground uppercase border-b">
            <tr><th className="py-2">Name</th><th>Email</th><th>Specialty</th><th>Role</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {shown.map((s) => (
              <tr key={s.id} className="border-b last:border-0">
                <td className="py-2 font-medium">{s.name}</td>
                <td>{s.email}</td>
                <td>{s.specialty ?? "—"}</td>
                <td><RoleSelect value={s.role} onChange={(role) => run(() => api.patch(`/admin/users/${s.id}`, { role }), "Role changed")} /></td>
                <td className="space-x-2 whitespace-nowrap">
                  <Button size="sm" variant="outline" onClick={() => resetPassword(s)}>Reset password</Button>
                  <Button size="sm" variant="ghost" onClick={() => remove(s)}>Delete</Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}