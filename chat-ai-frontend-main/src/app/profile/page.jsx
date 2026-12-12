"use client";

import { useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { toast } from "react-hot-toast";
import {
  selectCurrentToken,
  selectCurrentUser,
  setCredentials,
} from "@/redux/features/auth/authSlice";
import {
  useChangePasswordMutation,
  useGetProfileQuery,
  useUpdateProfileMutation,
} from "@/redux/features/user/userApi";
import { apiErrorMessage } from "@/helper/apiError";

const inputClass =
  "w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500";

export default function ProfilePage() {
  const dispatch = useDispatch();
  const user = useSelector(selectCurrentUser);
  const token = useSelector(selectCurrentToken);
  const { data: profile, isLoading, isError, refetch } = useGetProfileQuery(
    undefined,
    { skip: !user }
  );
  const [updateProfile, { isLoading: isSavingName }] =
    useUpdateProfileMutation();
  const [changePassword, { isLoading: isChangingPassword }] =
    useChangePasswordMutation();

  const [name, setName] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  useEffect(() => {
    if (profile?.name) setName(profile.name);
  }, [profile?.name]);

  const saveName = async (e) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      toast.error("Please enter your name");
      return;
    }
    try {
      const result = await updateProfile({ name: trimmed }).unwrap();
      // Keep the name shown elsewhere in the app in step
      dispatch(setCredentials({ user: { ...user, name: result.user.name }, token }));
      toast.success("Name updated");
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not update your name"));
    }
  };

  const savePassword = async (e) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      toast.error("The new password must be at least 8 characters");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("The new passwords don't match");
      return;
    }
    try {
      const result = await changePassword({
        currentPassword,
        newPassword,
      }).unwrap();
      // Other sessions are now signed out; this one continues with a new token
      if (result?.token) dispatch(setCredentials({ user, token: result.token }));
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      toast.success("Password changed");
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not change your password"));
    }
  };

  if (isLoading || !user) {
    return (
      <div className="flex-1 flex items-center justify-center p-8">
        <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-blue-500" />
      </div>
    );
  }

  if (isError || !profile) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-3 p-8">
        <p className="text-gray-700">Could not load your profile.</p>
        <button
          type="button"
          onClick={refetch}
          className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 cursor-pointer"
        >
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto bg-blue-50">
      <div className="max-w-xl mx-auto py-8 px-4 space-y-6">
        <h1 className="text-2xl font-bold text-gray-800">Your profile</h1>

        <section className="bg-white rounded-xl shadow p-6">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-gray-500">Email</dt>
            <dd className="text-gray-800 break-all">{profile.email}</dd>
            <dt className="text-gray-500">Credits</dt>
            <dd className="text-gray-800">
              {Math.floor(profile.totalTokens ?? 0).toLocaleString()}
            </dd>
            <dt className="text-gray-500">Member since</dt>
            <dd className="text-gray-800">
              {new Date(profile.createdAt).toLocaleDateString()}
            </dd>
          </dl>
        </section>

        <section className="bg-white rounded-xl shadow p-6">
          <h2 className="text-lg font-semibold text-gray-800 mb-4">Name</h2>
          <form onSubmit={saveName} className="flex flex-col sm:flex-row gap-2">
            <label htmlFor="profile-name" className="sr-only">
              Name
            </label>
            <input
              id="profile-name"
              value={name}
              maxLength={100}
              onChange={(e) => setName(e.target.value)}
              className={inputClass}
            />
            <button
              type="submit"
              disabled={isSavingName || name.trim() === profile.name}
              className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 cursor-pointer shrink-0"
            >
              {isSavingName ? "Saving..." : "Save"}
            </button>
          </form>
        </section>

        <section className="bg-white rounded-xl shadow p-6">
          <h2 className="text-lg font-semibold text-gray-800 mb-4">
            Change password
          </h2>
          {profile.hasPassword ? (
            <form onSubmit={savePassword} className="space-y-3">
              <div>
                <label
                  htmlFor="current-password"
                  className="block text-sm text-gray-600 mb-1"
                >
                  Current password
                </label>
                <input
                  id="current-password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label
                  htmlFor="new-password"
                  className="block text-sm text-gray-600 mb-1"
                >
                  New password (at least 8 characters)
                </label>
                <input
                  id="new-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className={inputClass}
                />
              </div>
              <div>
                <label
                  htmlFor="confirm-password"
                  className="block text-sm text-gray-600 mb-1"
                >
                  Confirm new password
                </label>
                <input
                  id="confirm-password"
                  type="password"
                  autoComplete="new-password"
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className={inputClass}
                />
              </div>
              <button
                type="submit"
                disabled={isChangingPassword}
                className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                {isChangingPassword ? "Changing..." : "Change password"}
              </button>
            </form>
          ) : (
            <p className="text-sm text-gray-600">
              You sign in with Google, so this account has no password to
              change.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
