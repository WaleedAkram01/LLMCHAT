import React, { useEffect, useState } from "react";
import { Input, Table, Tag } from "antd";
import { SearchOutlined } from "@ant-design/icons";
import { BASE_URL } from "../../network/routes";
import PageHeader from "../../components/PageHeader";

const fmt = (n) => Number(n || 0).toLocaleString();
const money = (n) => `$${Number(n || 0).toFixed(2)}`;

function Stat({ label, value }) {
  return (
    <div className="px-5 py-4">
      <p className="text-sm text-gray-500">{label}</p>
      <p className="text-2xl font-semibold text-gray-900 mt-1 tabular-nums">{value}</p>
    </div>
  );
}

const columns = [
  {
    title: "User",
    key: "user",
    render: (_, t) => (
      <div>
        <p className="font-medium text-gray-900">{t.userName}</p>
        <p className="text-xs text-gray-500">{t.userEmail}</p>
      </div>
    ),
  },
  { title: "Plan", dataIndex: "subscriptionName" },
  {
    title: "Amount",
    dataIndex: "amount",
    align: "right",
    sorter: (a, b) => a.amount - b.amount,
    render: (v) => <span className="font-medium tabular-nums">{money(v)}</span>,
  },
  { title: "Credits", dataIndex: "tokens", align: "right", render: (v) => fmt(v) },
  {
    title: "Type",
    key: "type",
    render: (_, t) =>
      t.amount > 0 ? (
        <Tag color={t.status === "completed" ? "green" : "red"}>{t.status === "completed" ? "Paid" : t.status}</Tag>
      ) : (
        <Tag color="blue">Given by admin</Tag>
      ),
  },
  {
    title: "Date",
    dataIndex: "purchasedAt",
    defaultSortOrder: "descend",
    sorter: (a, b) => new Date(a.purchasedAt) - new Date(b.purchasedAt),
    render: (v) =>
      v ? new Date(v).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "-",
  },
];

function SalesPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    fetch(`${BASE_URL}purchase/transactions`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("authToken")}` },
    })
      .then((r) => r.json())
      .then((d) => (d.status && Array.isArray(d.data) ? setRows(d.data) : setError(d.message || "Could not load payments")))
      .catch(() => setError("Could not reach the server"))
      .finally(() => setLoading(false));
  }, []);

  const paid = rows.filter((t) => t.amount > 0 && t.status === "completed");
  const q = search.trim().toLowerCase();
  const shown = q
    ? rows.filter((t) => `${t.userName} ${t.userEmail} ${t.subscriptionName}`.toLowerCase().includes(q))
    : rows;

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Payments">
        <Input
          allowClear
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search user or plan"
          prefix={<SearchOutlined className="text-gray-400" />}
          className="w-64"
        />
      </PageHeader>

      <div className="bg-white rounded-lg border border-gray-200 grid grid-cols-3 divide-x divide-gray-100 mb-6">
        <Stat label="Total revenue" value={money(paid.reduce((s, t) => s + t.amount, 0))} />
        <Stat label="Paid orders" value={fmt(paid.length)} />
        <Stat label="Given by admin" value={fmt(rows.filter((t) => !(t.amount > 0)).length)} />
      </div>

      {error ? (
        <p className="text-red-600">{error}</p>
      ) : (
        <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
          <Table
            rowKey={(t) => t.id ?? `${t.paymentIntentId}-${t.purchasedAt}`}
            dataSource={shown}
            columns={columns}
            loading={loading}
            pagination={{ pageSize: 10, hideOnSinglePage: true }}
            locale={{ emptyText: "No payments yet" }}
          />
        </div>
      )}
    </div>
  );
}

export default SalesPage;
