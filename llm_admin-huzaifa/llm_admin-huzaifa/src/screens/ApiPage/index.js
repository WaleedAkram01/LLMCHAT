import React, { useEffect, useState } from "react";
import PageHeader from "../../components/PageHeader";
import {
  Table,
  Button,
  Switch,
  Dropdown,
  Modal,
  Input,
  InputNumber,
  Checkbox,
  Tooltip,
  message,
} from "antd";
import { MoreOutlined, PlusOutlined, ExclamationCircleOutlined } from "@ant-design/icons";
import { BASE_URL } from "../../network/routes";

const headers = () => ({
  "Content-Type": "application/json",
  Authorization: `Bearer ${localStorage.getItem("authToken")}`,
});

const api = async (path, options = {}) => {
  const res = await fetch(`${BASE_URL}${path}`, { headers: headers(), ...options });
  return res.json();
};

const EMPTY_FORM = {
  id: null,
  name: "",
  model: "",
  key: "",
  url: "",
  inputCostPer1MTokens: 0,
  outputCostPer1MTokens: 0,
  marginMultiplier: 2,
  isAvailable: true,
};

// Two app-wide settings shown above the table
function SettingsRow() {
  const [credits, setCredits] = useState(null);
  const [guestLimit, setGuestLimit] = useState(null);

  useEffect(() => {
    api("credits").then((r) => r.status && setCredits(r.data.creditsPerDollar));
    api("admin/settings").then((r) => r.status && setGuestLimit(r.data.guestDailyLimit));
  }, []);

  const saveCredits = async () => {
    if (!(credits > 0)) return message.error("Enter a number above 0");
    const r = await api("credits", { method: "POST", body: JSON.stringify({ creditsPerDollar: credits }) });
    r.status ? message.success("Saved") : message.error(r.message || "Failed to save");
  };

  const saveGuestLimit = async () => {
    const r = await api("admin/settings", { method: "PUT", body: JSON.stringify({ guestDailyLimit: guestLimit }) });
    r.status ? message.success("Saved") : message.error(r.message || "Failed to save");
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-6">
      <div className="bg-white rounded-lg border border-gray-200 p-5">
        <p className="font-medium text-gray-900">Credits for $1</p>
        <p className="text-xs text-gray-500 mb-2">How many credits one dollar of model cost is worth.</p>
        <div className="flex gap-2">
          <InputNumber min={1} value={credits} onChange={setCredits} style={{ width: 140 }} />
          <Button onClick={saveCredits}>Save</Button>
        </div>
      </div>
      <div className="bg-white rounded-lg border border-gray-200 p-5">
        <p className="font-medium text-gray-900">Guest messages per day</p>
        <p className="text-xs text-gray-500 mb-2">For people without an account. 0 turns guest chat off.</p>
        <div className="flex gap-2">
          <InputNumber min={0} max={1000} value={guestLimit} onChange={setGuestLimit} style={{ width: 140 }} />
          <Button onClick={saveGuestLimit}>Save</Button>
        </div>
      </div>
    </div>
  );
}

function ApiKeysManager() {
  const [models, setModels] = useState([]);
  const [loading, setLoading] = useState(true);
  // Key check results: { [id]: { testing } | { ok, latencyMs, reason } }
  const [tests, setTests] = useState({});
  // The add/edit form; null when closed
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const r = await api("ai/allModels");
      setModels(r.status ? r.data.models : []);
    } catch {
      message.error("Could not load models");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const update = async (model, data, done) => {
    const r = await api(`ai/models/${model.id}`, { method: "PUT", body: JSON.stringify(data) });
    if (r.status) {
      message.success(done);
      load();
    } else message.error(r.message || "Failed to update");
  };

  const test = async (model) => {
    setTests((t) => ({ ...t, [model.id]: { testing: true } }));
    try {
      const r = await api(`ai/models/${model.id}/test`, { method: "POST" });
      setTests((t) => ({ ...t, [model.id]: r.data || { ok: false, reason: r.message || "test failed" } }));
    } catch {
      setTests((t) => ({ ...t, [model.id]: { ok: false, reason: "could not reach the server" } }));
    }
  };

  const remove = (model) =>
    Modal.confirm({
      title: `Delete ${model.name}?`,
      content: "If it has been used before, it is turned off instead, so its billing history stays.",
      icon: <ExclamationCircleOutlined />,
      okText: "Delete",
      okType: "danger",
      async onOk() {
        const r = await api(`ai/models/${model.id}`, { method: "DELETE" });
        r.status ? message.success(r.message || "Deleted") : message.error(r.message || "Failed to delete");
        load();
      },
    });

  const save = async () => {
    const data = {
      name: form.name.trim(),
      model: form.model.trim(),
      key: form.key.trim(),
      url: form.url.trim(),
      inputCostPer1MTokens: Number(form.inputCostPer1MTokens) || 0,
      outputCostPer1MTokens: Number(form.outputCostPer1MTokens) || 0,
      marginMultiplier: Number(form.marginMultiplier) || 2,
      isAvailable: form.isAvailable,
    };
    if (!data.name || !data.model || !data.key) return message.error("Name, model id and API key are required");
    setSaving(true);
    try {
      const r = form.id
        ? await api(`ai/models/${form.id}`, { method: "PUT", body: JSON.stringify(data) })
        : await api("ai/models", { method: "POST", body: JSON.stringify(data) });
      if (r.status) {
        message.success(form.id ? "Model updated" : "Model added");
        setForm(null);
        load();
      } else message.error(r.message || "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const edit = (m) =>
    setForm({
      id: m.id,
      name: m.name,
      model: m.model,
      key: m.key || "",
      url: m.url || "",
      inputCostPer1MTokens: m.inputCostPer1MTokens || 0,
      outputCostPer1MTokens: m.outputCostPer1MTokens || 0,
      marginMultiplier: m.marginMultiplier || 2,
      isAvailable: m.isAvailable,
    });

  const set = (field) => (value) => setForm((f) => ({ ...f, [field]: value?.target ? value.target.value : value }));

  const columns = [
    {
      title: "Model",
      key: "model",
      render: (_, m) => (
        <div>
          <div className="font-medium text-gray-900">{m.name}</div>
          <div className="text-gray-500 text-sm">{m.model}</div>
        </div>
      ),
    },
    {
      title: <Tooltip title="Off models are hidden from users">On</Tooltip>,
      key: "on",
      width: 80,
      render: (_, m) => (
        <Switch
          size="small"
          checked={m.isAvailable}
          onChange={() => update(m, { isAvailable: !m.isAvailable }, `${m.name} turned ${m.isAvailable ? "off" : "on"}`)}
        />
      ),
    },
    {
      title: <Tooltip title="People without an account can use it on the /guest page">Guests</Tooltip>,
      key: "guest",
      width: 90,
      render: (_, m) => (
        <Switch
          size="small"
          checked={m.guestAllowed}
          onChange={() =>
            update(m, { guestAllowed: !m.guestAllowed }, `${m.name} ${m.guestAllowed ? "hidden from" : "offered to"} guests`)
          }
        />
      ),
    },
    {
      title: <Tooltip title="What the provider charges per 1 million tokens, and our markup">Price per 1M tokens</Tooltip>,
      key: "price",
      render: (_, m) => (
        <div className="text-sm">
          <div>
            ${m.inputCostPer1MTokens} in · ${m.outputCostPer1MTokens} out
          </div>
          <div className="text-gray-500">{m.marginMultiplier}× margin</div>
        </div>
      ),
    },
    {
      title: "Key check",
      key: "test",
      render: (_, m) => {
        const t = tests[m.id];
        if (!t) return <span className="text-gray-400 text-sm">Not tested</span>;
        if (t.testing) return <span className="text-gray-500 text-sm">Testing...</span>;
        return t.ok ? (
          <span className="text-green-700 text-sm">✓ Works ({t.latencyMs} ms)</span>
        ) : (
          <span className="text-red-600 text-sm">✗ {t.reason}</span>
        );
      },
    },
    {
      title: "",
      key: "actions",
      width: 56,
      render: (_, m) => (
        <Dropdown
          trigger={["click"]}
          placement="bottomRight"
          menu={{
            items: [
              { key: "test", label: "Test key" },
              { key: "edit", label: "Edit" },
              { type: "divider" },
              { key: "delete", label: "Delete", danger: true },
            ],
            onClick: ({ key }) => {
              if (key === "test") test(m);
              if (key === "edit") edit(m);
              if (key === "delete") remove(m);
            },
          }}
        >
          <Button type="text" icon={<MoreOutlined />} aria-label={`Actions for ${m.name}`} />
        </Dropdown>
      ),
    },
  ];

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="AI models">
        <Button onClick={() => models.forEach(test)} disabled={!models.length}>
          Test all keys
        </Button>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setForm({ ...EMPTY_FORM })}>
          Add model
        </Button>
      </PageHeader>

      <SettingsRow />

      <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
        <Table
          rowKey="id"
          dataSource={models}
          columns={columns}
          loading={loading}
          pagination={false}
          locale={{ emptyText: "No models yet. Press Add model." }}
        />
      </div>

      <Modal
        title={form?.id ? `Edit ${form.name}` : "Add model"}
        open={!!form}
        onOk={save}
        okText={form?.id ? "Save" : "Add"}
        confirmLoading={saving}
        onCancel={() => setForm(null)}
        width={600}
      >
        {form && (
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 mt-4">
            <label className="col-span-1 text-sm">
              Name (shown to users)
              <Input value={form.name} onChange={set("name")} placeholder="e.g. GPT-4o" />
            </label>
            <label className="col-span-1 text-sm">
              Model id
              <Input value={form.model} onChange={set("model")} placeholder="e.g. gpt-4o" />
            </label>
            <label className="col-span-2 text-sm">
              API key
              <Input.Password value={form.key} onChange={set("key")} placeholder="The provider's API key" />
            </label>
            <label className="col-span-2 text-sm">
              API URL (leave empty for OpenAI)
              <Input value={form.url} onChange={set("url")} placeholder="e.g. https://api.groq.com/openai/v1" />
            </label>
            <label className="text-sm">
              Input cost ($ per 1M tokens)
              <InputNumber min={0} step={0.01} value={form.inputCostPer1MTokens} onChange={set("inputCostPer1MTokens")} style={{ width: "100%" }} />
            </label>
            <label className="text-sm">
              Output cost ($ per 1M tokens)
              <InputNumber min={0} step={0.01} value={form.outputCostPer1MTokens} onChange={set("outputCostPer1MTokens")} style={{ width: "100%" }} />
            </label>
            <label className="text-sm">
              Margin (2 = users pay double)
              <InputNumber min={0.1} step={0.1} value={form.marginMultiplier} onChange={set("marginMultiplier")} style={{ width: "100%" }} />
            </label>
            <div className="flex items-end pb-1">
              <Checkbox checked={form.isAvailable} onChange={(e) => set("isAvailable")(e.target.checked)}>
                Turned on
              </Checkbox>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

export default ApiKeysManager;
