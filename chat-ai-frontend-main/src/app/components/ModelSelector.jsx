
"use client";

import { useState, useEffect, useRef } from "react";
import { Zap } from "lucide-react";
import { useSelector } from "react-redux";
import {
  selectCurrentUser,
  selectCurrentToken,
} from "@/redux/features/auth/authSlice";
import toast from "react-hot-toast";

const ModelSelector = ({ onModelsSelected }) => {
  const [models, setModels] = useState([]);
  const [selectedModels, setSelectedModels] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [isOpen, setIsOpen] = useState(false);
  const prevSelectedModelsRef = useRef(selectedModels);
  const user = useSelector(selectCurrentUser);
  const token = useSelector(selectCurrentToken);

  useEffect(() => {
    const fetchModels = async () => {
      try {
        if (!user?.id) {
          setError("User not authenticated");
          setIsLoading(false);
          return;
        }
        setIsLoading(true);
        const response = await fetch(
          `${process.env.NEXT_PUBLIC_API_URL}ai/models?userId=${user.id}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(
            response.status === 404
              ? "No active plan. Choose a plan to start chatting."
              : body?.message || "Failed to load AI models"
          );
        }
        const data = await response.json();
        setModels(data.data.models || []);
      } catch (err) {
        const message =
          err instanceof TypeError
            ? "Can't reach the server. Check your connection and try again."
            : err.message;
        setError(message);
        console.error("Error fetching models:", err);
        toast.error(message);
      } finally {
        setIsLoading(false);
      }
    };

    fetchModels();
  }, []);

  useEffect(() => {
    if (
      prevSelectedModelsRef.current.length > 0 &&
      selectedModels.length === 0
    ) {
      onModelsSelected([]);
    }

    // Update the ref with current value for next comparison
    prevSelectedModelsRef.current = selectedModels;
  }, [selectedModels, onModelsSelected]);

  const handleModelToggle = (modelName) => {
    setSelectedModels((prev) => {
      // Create the new selected models array
      const newSelectedModels = prev.includes(modelName)
        ? prev.filter((name) => name !== modelName)
        : [...prev, modelName];

      return newSelectedModels;
    });
  };

  const handleApply = () => {
    if (selectedModels.length === 0) {
      toast.error("Please select at least one AI model", {
        duration: 3000,
        position: "top-center",
      });
      return;
    }

    // Pass the current selection to the parent component
    onModelsSelected(selectedModels);

    // Show success toast
    toast.success(
      `${selectedModels.length} model${
        selectedModels.length > 1 ? "s" : ""
      } selected`,
      {
        duration: 2000,
        position: "top-center",
      }
    );

    setIsOpen(false);
  };

  const toggleDropdown = () => {
    setIsOpen(!isOpen);
  };

  return (
    <div className="relative mb-4">
      <button
        onClick={toggleDropdown}
        className={`flex items-center cursor-pointer justify-between w-full min-h-11 px-4 py-2 bg-white text-gray-700 rounded-lg shadow hover:bg-gray-50 transition-colors ${
          selectedModels.length === 0 ? "border border-yellow-300" : ""
        }`}
      >
        <span className="flex items-center">
          <Zap
            className={`h-5 w-5 mr-2 ${
              selectedModels.length === 0
                ? "text-yellow-500 fill-yellow-500"
                : "text-blue-500 fill-blue-500"
            }`}
          />

          {selectedModels.length === 0
            ? "Select AI Models"
            : `${selectedModels.length} model${
                selectedModels.length > 1 ? "s" : ""
              } selected`}
        </span>
        <svg
          xmlns="http://www.w3.org/2000/svg"
          className={`h-5 w-5 transition-transform ${
            isOpen ? "transform rotate-180" : ""
          }`}
          viewBox="0 0 20 20"
          fill="currentColor"
        >
          <path
            fillRule="evenodd"
            d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {isOpen && (
        <div className="absolute z-10 mt-2 w-full bg-white rounded-lg shadow-lg border border-gray-200 overflow-hidden">
          <div className="p-3">
            <h3 className="font-medium text-gray-700 mb-2">Available Models</h3>

            {isLoading && (
              <div className="flex justify-center items-center py-4">
                <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-500"></div>
              </div>
            )}

            {error && (
              <div className="text-red-500 text-sm py-2">
                Error loading models: {error}
              </div>
            )}

            <div className="max-h-48 overflow-y-auto">
              {!isLoading &&
                !error &&
                models.map((model) => (
                  <div
                    key={model.name}
                    className="flex items-center py-2 hover:bg-gray-50 px-2 rounded"
                  >
                    <input
                      type="checkbox"
                      id={`model-${model.name}`}
                      checked={selectedModels.includes(model.name)}
                      onChange={() => handleModelToggle(model.name)}
                      className="form-checkbox h-4 w-4 text-blue-600 transition duration-150 ease-in-out"
                    />
                    <label
                      htmlFor={`model-${model.name}`}
                      className="ml-2 block text-sm leading-5 text-gray-700 cursor-pointer"
                    >
                      {model.name}
                      {model.supportsWebSearch && (
                        <span
                          className="ml-2 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-medium text-blue-700"
                          title="Can search the web when Web Search is on"
                        >
                          web
                        </span>
                      )}
                    </label>
                  </div>
                ))}

              {!isLoading && !error && models.length === 0 && (
                <div className="text-gray-500 text-sm py-2">
                  No models available
                </div>
              )}
            </div>
          </div>

          <div className="bg-gray-50 px-3 py-2 flex justify-end">
            <button
              onClick={() => setIsOpen(false)}
              className="mr-2 px-3 py-1 bg-white cursor-pointer text-gray-700 text-sm rounded border border-gray-300 hover:bg-gray-100 transition-colors pointer-coarse:min-h-11"
            >
              Cancel
            </button>
            <button
              onClick={handleApply}
              disabled={selectedModels.length === 0}
              title={selectedModels.length === 0 ? "Select at least one model" : undefined}
              className="px-3 py-1 text-sm rounded cursor-pointer text-white bg-blue-600 hover:bg-blue-700 transition-colors disabled:bg-gray-300 disabled:text-gray-600 disabled:cursor-not-allowed pointer-coarse:min-h-11"
            >
              Apply
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default ModelSelector;
