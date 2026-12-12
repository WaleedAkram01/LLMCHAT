import React, { useState, useEffect } from "react";
import { Button, Form, Input, message } from "antd";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import { BASE_URL } from "../../../network/routes";

const LoginScreen = () => {
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  // Check if already logged in on component mount
  useEffect(() => {
    const token = localStorage.getItem("authToken");
    if (token) {
      navigate("/", { replace: true });
    }
  }, [navigate]);

  const onFinish = async (values) => {
    const { email, password } = values;
    setLoading(true);

    try {
      const response = await axios.post(`${BASE_URL}admin/login`, {
        email,
        password,
      });

      if (response.data.success) {
        // Double-check the role on frontend (even though backend already checks)
        if (response.data.user?.role !== "admin") {
          throw new Error("Access denied. Admin privileges required.");
        }

        // Store authentication data
        localStorage.setItem("authToken", response.data.token);
        localStorage.setItem("adminEmail", email);
        localStorage.setItem("adminData", JSON.stringify(response.data.user));

        message.success("Admin login successful!");

        // Use a combination approach - navigate first, then reload if needed
        navigate("/", { replace: true });

        // Short delay then reload to ensure everything is refreshed
        setTimeout(() => {
          window.location.href = "/";
        }, 100);
      } else {
        throw new Error(response.data.message || "Login failed");
      }
    } catch (error) {
      console.error("Login error:", error);

      // Clear any existing auth data if login failed
      localStorage.removeItem("authToken");
      localStorage.removeItem("adminEmail");
      localStorage.removeItem("adminData");

      if (error.response) {
        // Server responded with error status
        message.error(error.response.data.message || "Login failed");
      } else {
        // Other errors (network, etc.)
        message.error(error.message || "An error occurred during login.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-gray-50 px-4">
      <div className="w-full max-w-sm">
        <p className="text-center text-2xl font-bold text-blue-600 tracking-tight mb-6">
          LLM<span className="font-light text-gray-400">chat</span>
          <span className="ml-2 text-sm font-medium text-gray-400">admin</span>
        </p>

        <div className="bg-white rounded-lg border border-gray-200 p-7">
          <h1 className="text-xl font-semibold text-gray-900">Log in</h1>
          <p className="text-sm text-gray-500 mb-5">Only for admins</p>

          <Form name="login_form" layout="vertical" onFinish={onFinish} requiredMark={false}>
            <Form.Item
              label="Email"
              name="email"
              rules={[
                { required: true, message: "Enter your email" },
                { type: "email", message: "Enter a valid email" },
              ]}
            >
              <Input size="large" type="email" placeholder="admin@example.com" />
            </Form.Item>
            <Form.Item
              label="Password"
              name="password"
              rules={[
                { required: true, message: "Enter your password" },
                { min: 8, message: "At least 8 characters" },
              ]}
            >
              <Input.Password size="large" placeholder="••••••••" />
            </Form.Item>
            <Button type="primary" htmlType="submit" size="large" block loading={loading}>
              Log in
            </Button>
          </Form>
        </div>
      </div>
    </div>
  );
};

export default LoginScreen;
