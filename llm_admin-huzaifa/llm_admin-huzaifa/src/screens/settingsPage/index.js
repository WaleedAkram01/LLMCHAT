import React, { useState } from "react";
import { Form, Input, Button, message } from "antd";
import PageHeader from "../../components/PageHeader";
import axios from "axios";
import { BASE_URL } from "../../network/routes";

function SettingsPage() {
  const [loading, setLoading] = useState(false);
  const [form] = Form.useForm();

  const onFinish = async (values) => {
    const { currentPassword, newPassword, confirmPassword } = values;
    setLoading(true);
    if (newPassword !== confirmPassword) {
      message.error("New passwords don't match!");
      setLoading(false);
      return;
    }

    try {
      const token = localStorage.getItem("authToken") || "";
      const response = await axios.put(
        `${BASE_URL}admin/change-admin-password`,
        {
          currentPassword,
          newPassword,
        },
        {
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );
      if (response.data.success) {
        // Other admin sessions are now signed out; this one keeps going
        if (response.data.token) {
          localStorage.setItem("authToken", response.data.token);
        }
        message.success("Password updated successfully");
        form.resetFields();
      } else {
        message.error(response.data.message || "Failed to update password");
      }
    } catch (error) {
      if (error.response) {
        message.error(error.response.data.message || "Password update failed");
      } else {
        message.error("An error occurred while updating the password.");
      }
    } finally {
      setLoading(false);
    }
  };

  const email = localStorage.getItem("adminEmail");

  return (
    <div className="p-8 max-w-6xl">
      <PageHeader title="Settings" />

      <div className="bg-white rounded-lg border border-gray-200 p-6 max-w-xl">
        <h2 className="text-base font-semibold text-gray-900">Change password</h2>
        <p className="text-sm text-gray-500 mb-5">
          Signed in as {email}. Other devices are logged out after a change.
        </p>
        <Form form={form} layout="vertical" onFinish={onFinish} requiredMark={false}>
          <Form.Item
            label="Current password"
            name="currentPassword"
            rules={[{ required: true, message: "Enter your current password" }]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item
            label="New password"
            name="newPassword"
            rules={[
              { required: true, message: "Enter a new password" },
              { min: 8, message: "At least 8 characters" },
            ]}
          >
            <Input.Password />
          </Form.Item>
          <Form.Item
            label="Confirm new password"
            name="confirmPassword"
            dependencies={["newPassword"]}
            rules={[
              { required: true, message: "Type the new password again" },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  return !value || getFieldValue("newPassword") === value
                    ? Promise.resolve()
                    : Promise.reject(new Error("The passwords do not match"));
                },
              }),
            ]}
          >
            <Input.Password />
          </Form.Item>
          <Button type="primary" htmlType="submit" loading={loading}>
            Update password
          </Button>
        </Form>
      </div>
    </div>
  );
}

export default SettingsPage;
