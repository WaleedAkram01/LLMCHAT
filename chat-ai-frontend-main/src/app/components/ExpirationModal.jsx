import React from "react";
import { AlertTriangle, CreditCard } from "lucide-react";

const ExpirationModal = ({ isExpired, onUpgrade }) => {
  if (!isExpired) return null;

  return (
    <div className="fixed inset-0 bg-blue-50/50 flex items-center justify-center z-50">
      <div className="bg-white rounded-lg shadow-xl max-w-md w-full mx-4 p-6">
        <div className="flex items-center justify-center mb-4">
          <div className="bg-red-100 rounded-full p-3">
            <AlertTriangle className="h-8 w-8 text-red-600" />
          </div>
        </div>

        <div className="text-center">
          <h2 className="text-xl font-semibold text-gray-900 mb-2">
            Subscription Expired
          </h2>
          <p className="text-gray-600 mb-6">
            Your subscription has expired or you don't have an active
            subscription. Please upgrade to continue using the chat service.
          </p>

          <div className="space-y-3">
            <button
              onClick={onUpgrade}
              className="w-full cursor-pointer bg-indigo-600 hover:bg-indigo-700 text-white font-medium py-2 px-4 rounded-md transition duration-200 flex items-center justify-center gap-2"
            >
              <CreditCard className="h-4 w-4" />
              Upgrade Subscription
            </button>

            <p className="text-xs text-gray-500">
              Contact support if you believe this is an error
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ExpirationModal;
