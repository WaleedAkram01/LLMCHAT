import React from "react";
import { NavLink, Route, Routes, Navigate } from "react-router-dom";
import { FiGrid, FiUsers, FiCpu, FiLayers, FiDollarSign, FiSettings, FiLogOut } from "react-icons/fi";

import AllUsers from "../../screens/allUsersPage";
import ApiPage from "../../screens/ApiPage/index";
import SettingsPage from "../../screens/settingsPage/index";
import SalesPage from "../../screens/salesPage/index";
import SubscriptionPage from "../../screens/SubscriptionPage/index";
import DashboardPage from "../../screens/DashboardPage/index";

const NAV = [
  { name: "Dashboard", route: "/dashboard", icon: FiGrid },
  { name: "Users", route: "/users", icon: FiUsers },
  { name: "AI models", route: "/api", icon: FiCpu },
  { name: "Plans", route: "/subscriptions", icon: FiLayers },
  { name: "Payments", route: "/sales", icon: FiDollarSign },
  { name: "Settings", route: "/settings", icon: FiSettings },
];

export function logout() {
  localStorage.removeItem("authToken");
  localStorage.removeItem("adminEmail");
  localStorage.removeItem("adminData");
  window.location.href = "/";
}

function Sidebar() {
  const email = localStorage.getItem("adminEmail") || "Admin";
  return (
    <aside className="fixed inset-y-0 left-0 z-20 w-16 lg:w-60 bg-white border-r border-gray-200 flex flex-col">
      <div className="h-14 flex items-center px-4 border-b border-gray-200">
        <span className="text-lg font-bold text-blue-600 tracking-tight lg:hidden">L</span>
        <span className="hidden lg:inline text-lg font-bold text-blue-600 tracking-tight">
          LLM<span className="font-light text-gray-400">chat</span>
          <span className="ml-2 text-xs font-medium text-gray-400 align-middle">admin</span>
        </span>
      </div>

      <nav className="flex-1 p-2 space-y-0.5">
        {NAV.map(({ name, route, icon: Icon }) => (
          <NavLink
              key={route}
              to={route}
              title={name}
              end
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-md px-3 py-2 text-sm ${
                  isActive ? "bg-gray-100 text-gray-900 font-medium" : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
                }`
              }
            >
              <Icon size={16} className="shrink-0" />
              <span className="hidden lg:inline">{name}</span>
            </NavLink>
        ))}
      </nav>

      <div className="p-2 border-t border-gray-200">
        <p className="hidden lg:block px-3 pt-1 pb-2 text-xs text-gray-500 truncate">{email}</p>
        <button
          type="button"
          onClick={logout}
          className="w-full flex items-center gap-3 rounded-md px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 hover:text-gray-900"
        >
          <FiLogOut size={16} className="shrink-0" />
          <span className="hidden lg:inline">Log out</span>
        </button>
      </div>
    </aside>
  );
}

const DrawerNavigation = () => (
  <div className="min-h-screen bg-gray-50">
    <Sidebar />
    <main className="ml-16 lg:ml-60">
      <Routes>
        <Route path="/users" element={<AllUsers />} />
        <Route path="/dashboard" element={<DashboardPage />} />
        <Route path="/api" element={<ApiPage />} />
        <Route path="/subscriptions" element={<SubscriptionPage />} />
        <Route path="/sales" element={<SalesPage />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </main>
  </div>
);

export default DrawerNavigation;
