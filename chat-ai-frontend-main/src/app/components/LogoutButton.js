"use client";

import React from "react";
import { useRouter } from "next/navigation";
import { useDispatch } from "react-redux";
import { logOut } from "../../redux/features/auth/authSlice";
import { apiSlice } from "../../redux/features/apiSlice";

const LogoutButton = ({ onLogout }) => {
  const dispatch = useDispatch();
  const router = useRouter();
  const handleLogout = async () => {
    dispatch(logOut());
    // Drop every cached response so the next user starts clean
    dispatch(apiSlice.util.resetApiState());
    if (onLogout) onLogout();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    router.replace("/");
  };
  return (
    <button
      onClick={handleLogout}
      className="bg-red-600 text-white py-2 px-4 cursor-pointer rounded-lg hover:bg-red-700 transition duration-300 font-medium shadow-md"
    >
      Sign Out
    </button>
  );
};

export default LogoutButton;
