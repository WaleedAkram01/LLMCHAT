import React, { useState, useEffect } from "react";
import PageHeader from "../../components/PageHeader";
import {
  Table,
  Input,
  InputNumber,
  Button,
  Dropdown,
  Modal as AntModal,
  message,
  Select,
  Tag,
} from "antd";
import { SearchOutlined, MoreOutlined, ExclamationCircleOutlined } from "@ant-design/icons";
import axios from "axios";
import { BASE_URL } from "../../network/routes";

const { confirm } = AntModal;

const authHeaders = () => ({
  headers: { Authorization: `Bearer ${localStorage.getItem("authToken")}` },
});
const fmt = (n) => Math.floor(Number(n || 0)).toLocaleString();

const AllUsers = () => {
  const [users, setUsers] = useState([]);
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  // Open dialogs: { user, ... }
  const [creditsFor, setCreditsFor] = useState(null);
  const [planFor, setPlanFor] = useState(null);
  const [usageFor, setUsageFor] = useState(null);

  useEffect(() => {
    fetchUsers();
    fetchPlans();
  }, []);

  const fetchUsers = async () => {
    try {
      setLoading(true);
      const res = await axios.get(`${BASE_URL}admin/get-users`, authHeaders());
      setUsers(res.data.data);
    } catch {
      message.error("Failed to load users");
    } finally {
      setLoading(false);
    }
  };

  const fetchPlans = async () => {
    try {
      const res = await axios.get(`${BASE_URL}subscriptions`, authHeaders());
      // The trial plan is given at sign-up, not by hand
      setPlans(res.data.data.filter((p) => !p.isTrialPlan));
    } catch {
      message.error("Failed to load plans");
    }
  };

  const q = search.toLowerCase();
  const shown = users.filter(
    (u) => u.email?.toLowerCase().includes(q) || u.name?.toLowerCase().includes(q)
  );

  const deleteUser = (user) =>
    confirm({
      title: `Delete ${user.name}?`,
      icon: <ExclamationCircleOutlined />,
      content: "The account, its chats, plans and payments are removed for good. This can't be undone. The email can be used to sign up again.",
      okText: "Delete for good",
      okType: "danger",
      async onOk() {
        try {
          await axios.delete(`${BASE_URL}admin/user/${user.id}`, authHeaders());
          message.success("User deleted");
          fetchUsers();
        } catch (error) {
          message.error(error.response?.data?.message || "Failed to delete user");
        }
      },
    });

  const toggleBan = (user) => {
    const banning = !user.isBanned;
    confirm({
      title: banning ? `Ban ${user.name}?` : `Unban ${user.name}?`,
      content: banning ? "They can't log in or chat until unbanned." : "They can log in and chat again.",
      icon: <ExclamationCircleOutlined />,
      okText: banning ? "Ban" : "Unban",
      okType: banning ? "danger" : "primary",
      async onOk() {
        try {
          const res = await axios.put(`${BASE_URL}admin/user/${user.id}/ban`, { banned: banning }, authHeaders());
          message.success(res.data.message);
          fetchUsers();
        } catch (error) {
          message.error(error.response?.data?.message || "Failed to update user");
        }
      },
    });
  };

  const saveCredits = async () => {
    const amount = Number(creditsFor?.amount);
    if (!amount) return message.warning("Enter an amount, e.g. 1000 or -1000");
    try {
      const res = await axios.put(`${BASE_URL}admin/user/${creditsFor.user.id}/credits`, { amount }, authHeaders());
      message.success(`New balance: ${fmt(res.data.data.totalTokens)}`);
      setCreditsFor(null);
      fetchUsers();
    } catch (error) {
      message.error(error.response?.data?.message || "Failed to update credits");
    }
  };

  const savePlan = async () => {
    if (!planFor?.planId) return message.warning("Pick a plan");
    try {
      const res = await axios.post(
        `${BASE_URL}subscriptions/assign-sub`,
        { userId: planFor.user.id, subscriptionId: planFor.planId },
        authHeaders()
      );
      message.success(res.data.message || "Plan given");
      setPlanFor(null);
      fetchUsers();
    } catch (error) {
      message.error(error.response?.data?.message || "Failed to give plan");
    }
  };

  const openUsage = async (user) => {
    setUsageFor({ user, data: null });
    try {
      const res = await axios.get(`${BASE_URL}admin/user/${user.id}/usage`, authHeaders());
      setUsageFor({ user, data: res.data.data });
    } catch {
      message.error("Failed to load usage");
      setUsageFor(null);
    }
  };

  const menuFor = (user) => ({
    items: [
      { key: "credits", label: "Add / remove credits" },
      { key: "plan", label: "Give a plan" },
      { key: "usage", label: "View usage" },
      { type: "divider" },
      { key: "ban", label: user.isBanned ? "Unban" : "Ban", danger: !user.isBanned },
      { key: "delete", label: "Delete", danger: true },
    ],
    onClick: ({ key }) => {
      if (key === "credits") setCreditsFor({ user, amount: null });
      if (key === "plan") setPlanFor({ user, planId: undefined });
      if (key === "usage") openUsage(user);
      if (key === "ban") toggleBan(user);
      if (key === "delete") deleteUser(user);
    },
  });

  const columns = [
    {
      title: "User",
      key: "user",
      render: (_, u) => (
        <div>
          <div className="font-medium text-gray-900">
            {u.name} {u.isBanned && <Tag color="red">Banned</Tag>}
          </div>
          <div className="text-gray-500 text-sm">{u.email}</div>
        </div>
      ),
    },
    {
      title: "Plan",
      key: "plan",
      render: (_, u) =>
        u.subscriptionNames?.length ? (
          u.subscriptionNames.map((name) => <Tag key={name}>{name}</Tag>)
        ) : (
          <span className="text-gray-400">No plan</span>
        ),
    },
    {
      title: "Credits",
      dataIndex: "totalTokens",
      key: "credits",
      align: "right",
      sorter: (a, b) => a.totalTokens - b.totalTokens,
      render: (c) => <span className="tabular-nums">{fmt(c)}</span>,
    },
    {
      title: "",
      key: "actions",
      width: 56,
      render: (_, u) => (
        <Dropdown menu={menuFor(u)} trigger={["click"]} placement="bottomRight">
          <Button type="text" icon={<MoreOutlined />} aria-label={`Actions for ${u.name}`} />
        </Dropdown>
      ),
    },
  ];

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Users" subtitle={`${users.length} users`}>
        <Input
          allowClear
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name or email"
          prefix={<SearchOutlined className="text-gray-400" />}
          className="w-64"
        />
      </PageHeader>

      <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
        <Table
          rowKey="id"
          dataSource={shown}
          columns={columns}
          loading={loading}
          pagination={{ pageSize: 10, hideOnSinglePage: true }}
        />
      </div>

      <AntModal
        title={`Credits: ${creditsFor?.user.name ?? ""}`}
        open={!!creditsFor}
        onOk={saveCredits}
        okText="Save"
        onCancel={() => setCreditsFor(null)}
      >
        {creditsFor && (
          <>
            <p className="mb-3">Balance now: <strong>{fmt(creditsFor.user.totalTokens)}</strong></p>
            <InputNumber
              autoFocus
              style={{ width: "100%" }}
              placeholder="1000 adds, -1000 removes"
              value={creditsFor.amount}
              onChange={(amount) => setCreditsFor((prev) => ({ ...prev, amount }))}
            />
          </>
        )}
      </AntModal>

      <AntModal
        title={`Give a plan: ${planFor?.user.name ?? ""}`}
        open={!!planFor}
        onOk={savePlan}
        okText="Give plan"
        onCancel={() => setPlanFor(null)}
      >
        <p className="mb-3 text-gray-600">Free of charge. The plan's credits are added to the balance.</p>
        <Select
          style={{ width: "100%" }}
          placeholder="Pick a plan"
          value={planFor?.planId}
          onChange={(planId) => setPlanFor((prev) => ({ ...prev, planId }))}
          options={plans.map((p) => ({ value: p.id, label: `${p.name} (${fmt(p.tokens)} credits)` }))}
        />
      </AntModal>

      <AntModal
        title={`Usage: ${usageFor?.user.name ?? ""}`}
        open={!!usageFor}
        footer={null}
        onCancel={() => setUsageFor(null)}
      >
        {!usageFor?.data ? (
          <p>Loading...</p>
        ) : (
          <>
            <Table
              size="small"
              rowKey="model"
              pagination={false}
              locale={{ emptyText: "No usage yet" }}
              dataSource={usageFor.data.byModel}
              columns={[
                { title: "Model", dataIndex: "model" },
                { title: "Answers", dataIndex: "calls", align: "right" },
                { title: "Credits", dataIndex: "credits", align: "right", render: fmt },
              ]}
            />
            {usageFor.data.transactions.length > 0 && (
              <>
                <h3 className="font-semibold mt-4 mb-1">Payments</h3>
                <ul className="text-sm text-gray-700">
                  {usageFor.data.transactions.map((t, i) => (
                    <li key={i}>
                      {new Date(t.purchasedAt).toLocaleDateString()}: {t.subscriptionName}, ${t.amount}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </AntModal>
    </div>
  );
};

export default AllUsers;
