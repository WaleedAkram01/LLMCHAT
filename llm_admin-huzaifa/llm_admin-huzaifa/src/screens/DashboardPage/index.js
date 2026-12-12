import React, { useEffect, useState } from "react";
import { Skeleton } from "antd";
import { BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, ResponsiveContainer } from "recharts";
import { BASE_URL } from "../../network/routes";
import PageHeader from "../../components/PageHeader";

const fmt = (n, digits = 0) =>
  Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: digits });

function timeAgo(date) {
  const mins = Math.round((Date.now() - new Date(date)) / 60000);
  if (mins < 60) return `${Math.max(mins, 1)} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 30) return days === 1 ? "yesterday" : `${days} days ago`;
  const months = Math.round(days / 30);
  return months === 1 ? "1 month ago" : `${months} months ago`;
}

function Stat({ label, value, sub }) {
  return (
    <div className="px-5 py-4">
      <p className="text-sm text-gray-500">{label}</p>
      <p className="text-2xl font-semibold text-gray-900 mt-1 tabular-nums">{value}</p>
      <p className="text-xs text-gray-400 mt-0.5">{sub}</p>
    </div>
  );
}

function Card({ title, right, children, className = "" }) {
  return (
    <div className={`bg-white rounded-lg border border-gray-200 ${className}`}>
      <div className="flex items-center justify-between px-5 py-3 border-b border-gray-100">
        <h2 className="text-sm font-semibold text-gray-900">{title}</h2>
        {right && <span className="text-xs text-gray-500">{right}</span>}
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

// The last 14 days, oldest first, with 0 for days without answers
function last14Days(daily) {
  const byDay = Object.fromEntries(daily.map((d) => [d.day, d.answers]));
  return Array.from({ length: 14 }, (_, i) => {
    const date = new Date();
    date.setDate(date.getDate() - (13 - i));
    return {
      label: date.toLocaleDateString(undefined, { day: "numeric", month: "short" }),
      answers: byDay[date.toLocaleDateString("en-CA")] || 0,
    };
  });
}

function ActivityChart({ days }) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <BarChart data={days} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
        <CartesianGrid vertical={false} stroke="#f3f4f6" />
        <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#9ca3af" }} tickLine={false} axisLine={false} interval={1} />
        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#9ca3af" }} tickLine={false} axisLine={false} />
        <Tooltip
          cursor={{ fill: "#f9fafb" }}
          formatter={(v) => [v, "Answers"]}
          contentStyle={{ borderRadius: 6, border: "1px solid #e5e7eb", fontSize: 12 }}
        />
        <Bar dataKey="answers" fill="#2563eb" radius={[3, 3, 0, 0]} maxBarSize={22} />
      </BarChart>
    </ResponsiveContainer>
  );
}

function ModelList({ perModel }) {
  if (perModel.length === 0) return <p className="text-sm text-gray-500">No answers yet.</p>;
  const max = perModel[0].calls;
  return (
    <ul className="space-y-3.5">
      {perModel.map((m) => (
        <li key={m.model}>
          <div className="flex justify-between text-sm mb-1">
            <span className="text-gray-700">{m.model}</span>
            <span className="text-gray-900 tabular-nums">{fmt(m.calls)}</span>
          </div>
          <div className="h-1.5 bg-gray-100 rounded-full">
            <div className="h-1.5 bg-blue-600 rounded-full" style={{ width: `${(m.calls / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function UserList({ users, right }) {
  if (users.length === 0) return <p className="text-sm text-gray-500">Nobody yet.</p>;
  return (
    <ul className="divide-y divide-gray-100 -my-2">
      {users.map((u) => (
        <li key={u.id} className="flex items-center gap-3 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-sm text-gray-900 truncate">{u.name}</p>
            <p className="text-xs text-gray-500 truncate">{u.email}</p>
          </div>
          <span className="text-xs text-gray-500 whitespace-nowrap">{right(u)}</span>
        </li>
      ))}
    </ul>
  );
}

function LoadingState() {
  return (
    <div className="p-8 max-w-6xl">
      <Skeleton.Input active style={{ width: 160, marginBottom: 24 }} />
      <div className="bg-white rounded-lg border border-gray-200 p-5 mb-6">
        <Skeleton active paragraph={{ rows: 1 }} />
      </div>
      <div className="bg-white rounded-lg border border-gray-200 p-5">
        <Skeleton active paragraph={{ rows: 6 }} />
      </div>
    </div>
  );
}

function DashboardPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(`${BASE_URL}admin/dashboard`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("authToken")}` },
    })
      .then((r) => r.json())
      .then((result) => {
        if (result.status) setData(result.data);
        else setError(result.message || "Could not load the dashboard");
      })
      .catch(() => setError("Could not reach the server"));
  }, []);

  if (error) return <p className="p-8 text-red-600">{error}</p>;
  if (!data) return <LoadingState />;

  const days = last14Days(data.daily);
  const last14 = days.reduce((sum, d) => sum + d.answers, 0);

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Dashboard" />

      <div className="bg-white rounded-lg border border-gray-200 grid grid-cols-2 lg:grid-cols-4 divide-x divide-gray-100 mb-6">
        <Stat label="Users" value={fmt(data.users.total)} sub={`${fmt(data.users.newThisWeek)} new this week`} />
        <Stat label="AI answers" value={fmt(data.answers.total)} sub={`${fmt(data.answers.thisWeek)} this week`} />
        <Stat
          label="Revenue"
          value={`$${fmt(data.revenue.totalUsd, 2)}`}
          sub={`${fmt(data.revenue.payments)} ${data.revenue.payments === 1 ? "payment" : "payments"}`}
        />
        <Stat label="Guest messages" value={fmt(data.guests.messages)} sub="without an account" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mb-6">
        <Card title="AI answers per day" right={`${fmt(last14)} in the last 14 days`} className="lg:col-span-2">
          <ActivityChart days={days} />
        </Card>
        <Card title="Answers per model" right={`${data.models.enabled} of ${data.models.total} models on`}>
          <ModelList perModel={data.perModel} />
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card title="Newest users">
          <UserList users={data.newestUsers} right={(u) => timeAgo(u.createdAt)} />
        </Card>
        <Card title="Most active users">
          <UserList users={data.topUsers} right={(u) => `${fmt(u.answers)} answers`} />
        </Card>
      </div>
    </div>
  );
}

export default DashboardPage;
