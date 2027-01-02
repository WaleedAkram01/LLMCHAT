import React, { useEffect, useState } from "react";
import axios from "axios";
import { Button, Dropdown, Form, Input, InputNumber, Modal, Select, Skeleton, Switch, Tag, message } from "antd";
import { PlusOutlined, MoreOutlined } from "@ant-design/icons";
import { FiCheck } from "react-icons/fi";
import { BASE_URL } from "../../network/routes";
import PageHeader from "../../components/PageHeader";

const auth = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem("authToken")}` } });
const fmt = (n) => Number(n || 0).toLocaleString();

const TYPE_INFO = {
  TRIAL: "Free plan every new user gets once",
  BASIC: "Paid plan",
  STANDARD: "Paid plan",
};

function PlanCard({ plan, onEdit, onDelete }) {
  const free = !plan.priceMonthly && !plan.priceYearly;
  const limited = plan.aiModels.length > 0;
  return (
    <div className="bg-white rounded-lg border border-gray-200 p-5 flex flex-col">
      <div className="flex items-start justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-base font-semibold text-gray-900">{plan.name}</h3>
            {plan.isTrialPlan && <Tag color="blue">Trial</Tag>}
            {!plan.isVisible && <Tag>Hidden</Tag>}
          </div>
          <p className="text-sm text-gray-500">{plan.description || TYPE_INFO[plan.planType]}</p>
        </div>
        <Dropdown
          trigger={["click"]}
          menu={{
            items: [
              { key: "edit", label: "Edit" },
              { key: "delete", label: "Delete", danger: true },
            ],
            onClick: ({ key }) => (key === "edit" ? onEdit(plan) : onDelete(plan)),
          }}
        >
          <Button type="text" icon={<MoreOutlined />} aria-label={`Actions for ${plan.name}`} />
        </Dropdown>
      </div>

      <div className="mt-4">
        {free ? (
          <p className="text-2xl font-semibold text-gray-900">Free</p>
        ) : (
          <>
            {plan.priceMonthly ? (
              <p className="text-2xl font-semibold text-gray-900">
                ${plan.priceMonthly}
                <span className="text-base font-normal text-gray-500"> / month</span>
              </p>
            ) : null}
            {plan.priceYearly ? (
              <p className="text-sm text-gray-500">or ${plan.priceYearly} / year</p>
            ) : null}
          </>
        )}
      </div>

      <ul className="mt-4 space-y-2 text-sm text-gray-700 flex-1">
        <li className="flex items-center gap-2">
          <FiCheck className="text-gray-400" /> {fmt(plan.tokens)} credits
          {plan.isTrialPlan ? "" : " a month"}
          {plan.priceYearly ? ` (${fmt(plan.tokens * 12)} on yearly)` : ""}
        </li>
        <li className="flex items-center gap-2">
          <FiCheck className="text-gray-400" /> Lasts {plan.durationDays || 30} days
        </li>
        <li className="flex items-start gap-2">
          <FiCheck className="text-gray-400 mt-1 shrink-0" />
          {limited ? plan.aiModels.map((m) => m.name).join(", ") : "All models that are on"}
        </li>
        {plan.carryOverTokens && (
          <li className="flex items-center gap-2">
            <FiCheck className="text-gray-400" /> Unused credits are kept at renewal
          </li>
        )}
      </ul>
    </div>
  );
}

function PlanForm({ plan, models, onClose, onSaved }) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const planType = Form.useWatch("planType", form);
  const editing = !!plan?.id;

  useEffect(() => {
    form.setFieldsValue(
      editing
        ? {
            name: plan.name,
            description: plan.description || "",
            planType: plan.planType || "STANDARD",
            priceMonthly: plan.priceMonthly,
            priceYearly: plan.priceYearly,
            tokens: plan.tokens,
            durationDays: plan.durationDays || 30,
            aiModelIds: plan.aiModels.map((m) => m.id),
            carryOverTokens: plan.carryOverTokens,
            isVisible: plan.isVisible,
          }
        : { planType: "STANDARD", durationDays: 30, aiModelIds: [], carryOverTokens: false, isVisible: true }
    );
  }, [plan, editing, form]);

  const save = async (v) => {
    const trial = v.planType === "TRIAL";
    if (!trial && !(v.priceMonthly > 0) && !(v.priceYearly > 0)) {
      return message.error("A paid plan needs a monthly or yearly price");
    }
    const body = {
      name: v.name,
      description: v.description || "",
      planType: v.planType,
      isTrialPlan: trial,
      // 0 removes a price; an empty field would keep the old one
      priceMonthly: trial ? 0 : v.priceMonthly || 0,
      priceYearly: trial ? 0 : v.priceYearly || 0,
      tokens: v.tokens,
      durationDays: v.durationDays,
      renewalType: trial ? "NONE" : plan?.renewalType && plan.renewalType !== "NONE" ? plan.renewalType : "MONTHLY",
      aiModelIds: v.aiModelIds || [],
      carryOverTokens: v.carryOverTokens,
      isVisible: v.isVisible,
    };
    setSaving(true);
    try {
      if (editing) await axios.put(`${BASE_URL}subscriptions/${plan.id}`, body, auth());
      else await axios.post(`${BASE_URL}subscriptions`, body, auth());
      message.success(editing ? "Plan updated" : "Plan added");
      onSaved();
    } catch (e) {
      message.error(e.response?.data?.message || "Could not save the plan");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={editing ? `Edit ${plan.name}` : "Add plan"}
      onCancel={onClose}
      onOk={() => form.submit()}
      okText={editing ? "Save" : "Add plan"}
      confirmLoading={saving}
      width={560}
      destroyOnClose
    >
      <Form form={form} layout="vertical" onFinish={save} requiredMark={false} className="mt-4">
        <Form.Item name="name" label="Name" rules={[{ required: true, message: "Enter a name" }]}>
          <Input placeholder="e.g. Pro plan" />
        </Form.Item>
        <Form.Item name="description" label="Short description">
          <Input placeholder="Shown to users on the plans page" />
        </Form.Item>
        <Form.Item name="planType" label="Type" extra={TYPE_INFO[planType]}>
          <Select
            options={[
              { value: "STANDARD", label: "Standard" },
              { value: "BASIC", label: "Basic" },
              { value: "TRIAL", label: "Free trial" },
            ]}
          />
        </Form.Item>

        {planType !== "TRIAL" && (
          <div className="grid grid-cols-2 gap-4">
            <Form.Item name="priceMonthly" label="Price per month ($)">
              <InputNumber min={0} step={1} className="w-full" placeholder="Leave empty for none" />
            </Form.Item>
            <Form.Item name="priceYearly" label="Price per year ($)">
              <InputNumber min={0} step={1} className="w-full" placeholder="Leave empty for none" />
            </Form.Item>
          </div>
        )}

        <div className="grid grid-cols-2 gap-4">
          <Form.Item
            name="tokens"
            label="Credits"
            extra={planType === "TRIAL" ? undefined : "Per month. A yearly plan gets 12 times this at the start."}
            rules={[{ required: true, message: "Enter credits" }]}>
            <InputNumber min={1} step={1000} className="w-full" />
          </Form.Item>
          <Form.Item name="durationDays" label="Lasts (days)" rules={[{ required: true, message: "Enter days" }]}>
            <InputNumber min={1} className="w-full" />
          </Form.Item>
        </div>

        <Form.Item
          name="aiModelIds"
          label="Models in this plan"
          extra="Leave empty to allow every model that is on. A model you add later must be picked here too."
        >
          <Select
            mode="multiple"
            placeholder="Pick models"
            options={models.map((m) => ({ value: m.id, label: m.name }))}
          />
        </Form.Item>

        <div className="flex gap-8">
          <Form.Item name="isVisible" label="Show to users" valuePropName="checked">
            <Switch />
          </Form.Item>
          <Form.Item name="carryOverTokens" label="Keep unused credits at renewal" valuePropName="checked">
            <Switch />
          </Form.Item>
        </div>
      </Form>
    </Modal>
  );
}

function SubscriptionPage() {
  const [plans, setPlans] = useState(null);
  const [models, setModels] = useState([]);
  // The plan being added ({}) or edited; null when the form is closed
  const [editing, setEditing] = useState(null);

  const load = () =>
    axios
      .get(`${BASE_URL}subscriptions`)
      .then((r) => setPlans(r.data.data || []))
      .catch(() => {
        setPlans([]);
        message.error("Could not load plans");
      });

  useEffect(() => {
    load();
    axios
      .get(`${BASE_URL}ai/allModels`, auth())
      .then((r) => setModels((r.data.data?.models || []).filter((m) => m.isAvailable)))
      .catch(() => {});
  }, []);

  const remove = (plan) =>
    Modal.confirm({
      title: `Delete ${plan.name}?`,
      content: "If any user has this plan, it is hidden instead of deleted, and they keep it.",
      okText: "Delete",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          const r = await axios.delete(`${BASE_URL}subscriptions/${plan.id}`, auth());
          message.success(r.data.message || "Plan deleted");
          load();
        } catch (e) {
          message.error(e.response?.data?.message || "Could not delete the plan");
        }
      },
    });

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Plans">
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({})}>
          Add plan
        </Button>
      </PageHeader>

      {!plans ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {[1, 2, 3].map((i) => (
            <div key={i} className="bg-white rounded-lg border border-gray-200 p-5">
              <Skeleton active paragraph={{ rows: 4 }} />
            </div>
          ))}
        </div>
      ) : plans.length === 0 ? (
        <p className="text-gray-500">No plans yet. Press Add plan.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {plans.map((p) => (
            <PlanCard key={p.id} plan={p} onEdit={setEditing} onDelete={remove} />
          ))}
        </div>
      )}

      {editing && (
        <PlanForm
          plan={editing}
          models={models}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
    </div>
  );
}

export default SubscriptionPage;
