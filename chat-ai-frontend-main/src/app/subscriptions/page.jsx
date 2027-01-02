"use client";
import { useEffect, useState } from "react";
import { HiCheckCircle } from "react-icons/hi";
import { useSelector } from "react-redux";
import toast from "react-hot-toast";
import { apiErrorMessage } from "@/helper/apiError";
import { selectCurrentUser } from "@/redux/features/auth/authSlice";
import {
  useCancelSubscriptionMutation,
  useChangePlanMutation,
  useCreateSubscriptionSessionMutation,
  useGetActiveSubscriptionQuery,
  useGetPaymentHistoryQuery,
  useGetSubscriptionsQuery,
  useOpenBillingPortalMutation,
  usePreviewPlanChangeMutation,
  useResumeSubscriptionMutation,
} from "@/redux/features/subscription/subscriptionApi";

const formatDate = (value) =>
  value
    ? new Date(value).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    : "";
const formatCredits = (n) => Math.floor(n || 0).toLocaleString("en-US");
const formatPrice = (n) => `$${Number(n || 0).toLocaleString("en-US")}`;

const priceOf = (plan, renewal) =>
  renewal === "YEARLY" ? plan.priceYearly : plan.priceMonthly;
// A yearly plan gives the whole year's credits at the start
const creditsOf = (plan, renewal) => plan.tokens * (renewal === "YEARLY" ? 12 : 1);

const secondaryButton =
  "px-4 py-2 text-sm font-medium rounded-lg border border-gray-300 text-gray-700 bg-white hover:bg-gray-50 disabled:opacity-50 cursor-pointer pointer-coarse:min-h-11";
const primaryButton =
  "px-4 py-2 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 cursor-pointer pointer-coarse:min-h-11";

function Dialog({ title, children, onClose, busy, confirmLabel, onConfirm }) {
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !busy && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="plan-dialog-title"
        className="bg-white rounded-xl shadow-xl max-w-md w-full p-6"
      >
        <h2 id="plan-dialog-title" className="text-lg font-semibold text-gray-900 mb-4">
          {title}
        </h2>
        {children}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className={secondaryButton} onClick={onClose} disabled={busy}>
            Go back
          </button>
          <button
            type="button"
            className={primaryButton}
            onClick={onConfirm}
            disabled={busy}
            autoFocus
          >
            {busy ? "Please wait..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, strong }) {
  return (
    <div className={`flex justify-between gap-4 ${strong ? "font-semibold text-gray-900" : "text-gray-700"}`}>
      <dt>{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}

function ChangeDetails({ quote }) {
  const period = quote.renewalType === "YEARLY" ? "year" : "month";
  if (quote.kind === "downgrade") {
    return (
      <p className="text-sm text-gray-700">
        You keep {quote.currentPlanName} and its credits until{" "}
        {formatDate(quote.effectiveAt)}. On that day {quote.planName} starts at{" "}
        {formatPrice(quote.price)} a {period} with {formatCredits(quote.credits)} credits.
        Nothing is charged today.
      </p>
    );
  }
  if (quote.kind === "keep") {
    return (
      <p className="text-sm text-gray-700">
        The planned change is removed, and {quote.planName} renews on{" "}
        {formatDate(quote.effectiveAt)} as before.
      </p>
    );
  }
  return (
    <>
      <dl className="space-y-2 text-sm">
        <Row label={`${quote.planName}, one ${period}`} value={formatPrice(quote.price)} />
        {quote.discount > 0 && (
          <Row
            label={`Unused ${quote.currentPlanName} credits`}
            value={`−${formatPrice(quote.discount)}`}
          />
        )}
        <div className="border-t border-gray-200 pt-2">
          <Row label="Charged to your card today" value={formatPrice(quote.dueToday)} strong />
        </div>
      </dl>
      <p className="mt-4 text-sm text-gray-700">
        Your {quote.currentPlanName} credits are replaced by {formatCredits(quote.credits)} new
        ones, and a new {period} starts today.
        {quote.bonusCredits > 0 &&
          ` Your ${formatCredits(quote.bonusCredits)} bonus credits stay.`}
      </p>
    </>
  );
}

function CurrentPlan({ status, onCancel, onResume, onCard, busy }) {
  const plan = status.subscription;
  const unpaid = plan.stripeSubscriptionStatus === "past_due";
  const end = formatDate(plan.currentPeriodEnd || plan.expiresAt);
  const left = Math.min(status.planCredits, plan.tokens);
  const bonus = Math.max(status.userTokens - status.planCredits, 0);
  const percent = plan.tokens > 0 ? Math.round((left / plan.tokens) * 100) : 0;

  let when = plan.isPaid ? `Renews on ${end}` : `Ends on ${end}`;
  if (plan.cancelAtPeriodEnd) when = `Cancelled. You can use it until ${end}`;
  else if (plan.pendingPlan) when = `Changes to ${plan.pendingPlan.name} on ${end}`;

  return (
    <section className="mb-12 bg-white rounded-xl shadow-lg p-6">
      {unpaid && (
        <div role="alert" className="mb-4 rounded-lg bg-red-50 p-4 text-sm text-red-800">
          Your last payment failed. Update your card to keep your plan.
        </div>
      )}
      <div className="flex flex-col md:flex-row md:items-start justify-between gap-6">
        <div>
          <p className="text-sm text-gray-500">Your plan</p>
          <h2 className="text-xl font-bold text-gray-900">
            {plan.name}
            {plan.isPaid && (
              <span className="ml-2 text-sm font-normal text-gray-500">
                {plan.renewalType === "YEARLY" ? "yearly" : "monthly"}
              </span>
            )}
          </h2>
          {end && <p className="mt-1 text-sm text-gray-600">{when}</p>}
          {plan.isPaid && (
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                className={unpaid ? primaryButton : secondaryButton}
                onClick={onCard}
                disabled={busy}
              >
                Manage card
              </button>
              {plan.cancelAtPeriodEnd ? (
                <button type="button" className={primaryButton} onClick={onResume} disabled={busy}>
                  Resume plan
                </button>
              ) : (
                <button type="button" className={secondaryButton} onClick={onCancel} disabled={busy}>
                  Cancel plan
                </button>
              )}
            </div>
          )}
        </div>

        <div className="w-full md:w-72">
          <p className="text-sm text-gray-500">Plan credits left</p>
          <p className="text-xl font-bold text-gray-900">
            {formatCredits(left)}
            <span className="text-sm font-normal text-gray-500">
              {" "}
              of {formatCredits(plan.tokens)}
            </span>
          </p>
          <div
            role="progressbar"
            aria-label="Plan credits left"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="mt-2 h-2 rounded-full bg-gray-200 overflow-hidden"
          >
            <div className="h-full bg-blue-600" style={{ width: `${percent}%` }} />
          </div>
          {bonus >= 1 && (
            <p className="mt-2 text-sm text-gray-600">
              Plus {formatCredits(bonus)} bonus credits that stay with you
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

function PaymentHistory({ userId }) {
  const { data: payments = [] } = useGetPaymentHistoryQuery(userId, { skip: !userId });
  if (payments.length === 0) return null;
  return (
    <section className="mt-12 bg-white rounded-xl shadow-lg p-6">
      <h2 className="text-lg font-bold text-gray-900 mb-4">Payments</h2>
      <div className="overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="text-gray-500 border-b border-gray-200">
            <tr>
              <th className="py-2 pr-4 font-medium">Date</th>
              <th className="py-2 pr-4 font-medium">Plan</th>
              <th className="py-2 pr-4 font-medium text-right">Credits</th>
              <th className="py-2 font-medium text-right">Paid</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.id} className="border-b border-gray-100 last:border-0 text-gray-800">
                <td className="py-2 pr-4 whitespace-nowrap">{formatDate(p.purchasedAt)}</td>
                <td className="py-2 pr-4">{p.subscriptionName}</td>
                <td className="py-2 pr-4 text-right">{formatCredits(p.tokens)}</td>
                <td className="py-2 text-right">
                  {p.status === "manual" ? "Free" : formatPrice(p.amount)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function SubscriptionsPage() {
  const user = useSelector(selectCurrentUser);
  // null until the user picks one: then it follows their current plan
  const [pickedRenewal, setPickedRenewal] = useState(null);
  const [workingId, setWorkingId] = useState(null);
  // { type: "change", quote } or { type: "cancel" }
  const [dialog, setDialog] = useState(null);

  const plansQuery = useGetSubscriptionsQuery();
  // Always fresh: the card or plan may have changed on Stripe's page
  const statusQuery = useGetActiveSubscriptionQuery(user?.id, {
    skip: !user?.id,
    refetchOnMountOrArgChange: true,
  });
  const [createSession] = useCreateSubscriptionSessionMutation();
  const [previewChange] = usePreviewPlanChangeMutation();
  const [changePlan, { isLoading: isChanging }] = useChangePlanMutation();
  const [cancelPlan, { isLoading: isCancelling }] = useCancelSubscriptionMutation();
  const [resumePlan, { isLoading: isResuming }] = useResumeSubscriptionMutation();
  const [openPortal, { isLoading: isOpeningPortal }] = useOpenBillingPortalMutation();

  const status = statusQuery.data;
  const current = status?.hasActiveSubscription ? status.subscription : null;
  const renewal =
    pickedRenewal ?? (current?.isPaid && current.renewalType === "YEARLY" ? "YEARLY" : "MONTHLY");

  const plans = (plansQuery.data || [])
    .filter((plan) => !plan.isTrialPlan && plan.isVisible)
    .sort((a, b) => (priceOf(a, renewal) || 0) - (priceOf(b, renewal) || 0));
  const currentPlan = current?.isPaid && plans.find((plan) => plan.id === current.id);
  const currentPrice = currentPlan ? priceOf(currentPlan, current.renewalType) || 0 : 0;

  const choose = async (plan) => {
    const body = { userId: user.id, subscriptionId: plan.id, renewalType: renewal };
    setWorkingId(plan.id);
    try {
      if (current?.isPaid) {
        setDialog({ type: "change", quote: await previewChange(body).unwrap() });
        setWorkingId(null);
        return;
      }
      const { sessionUrl } = await createSession(body).unwrap();
      // Stays "Please wait..." until the browser leaves for Stripe
      window.location.href = sessionUrl;
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not start the payment"));
      // A plan bought in another tab
      if (error?.data?.useChangePlan) statusQuery.refetch();
      setWorkingId(null);
    }
  };

  const confirmDialog = async () => {
    try {
      const result =
        dialog.type === "cancel"
          ? await cancelPlan({ userId: user.id }).unwrap()
          : await changePlan({
              userId: user.id,
              subscriptionId: dialog.quote.planId,
              renewalType: dialog.quote.renewalType,
            }).unwrap();
      toast.success(result.message);
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not change your plan"), { duration: 8000 });
    }
    setDialog(null);
  };

  const resume = async () => {
    try {
      toast.success((await resumePlan({ userId: user.id }).unwrap()).message);
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not resume your plan"));
    }
  };

  const manageCard = async () => {
    try {
      window.location.href = (await openPortal({ userId: user.id }).unwrap()).url;
    } catch (error) {
      toast.error(apiErrorMessage(error, "Could not open the card page"));
    }
  };

  // What the button of one plan card says and does
  const actionFor = (plan) => {
    const price = priceOf(plan, renewal);
    if (!price) {
      return { label: `No ${renewal === "YEARLY" ? "yearly" : "monthly"} price`, disabled: true };
    }
    if (!current?.isPaid) return { label: "Subscribe" };
    if (current.id === plan.id && current.renewalType === renewal) {
      return current.pendingPlan
        ? { label: "Keep this plan" }
        : { label: "Current plan", disabled: true };
    }
    if (current.pendingPlan?.id === plan.id && current.renewalType === renewal) {
      return { label: "Starts at renewal", disabled: true };
    }
    if (current.renewalType === "YEARLY" && renewal === "MONTHLY") {
      return { label: "After your yearly plan ends", disabled: true };
    }
    if (current.stripeSubscriptionStatus === "past_due") {
      return { label: "Update your card first", disabled: true };
    }
    if (price > currentPrice) {
      return { label: current.id === plan.id ? "Switch to yearly" : "Upgrade" };
    }
    return { label: "Switch at renewal" };
  };

  if (plansQuery.isLoading || statusQuery.isLoading) {
    return (
      <div className="min-h-screen bg-blue-50 flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-500" />
      </div>
    );
  }

  if (plansQuery.error || statusQuery.error) {
    return (
      <div className="min-h-screen bg-blue-50 flex items-center justify-center">
        <div className="bg-white p-6 rounded-lg shadow-md text-center">
          <h1 className="text-xl font-bold text-gray-900 mb-2">Could not load the plans</h1>
          <p className="text-gray-700">
            {apiErrorMessage(plansQuery.error || statusQuery.error)}
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className={`mt-4 ${primaryButton}`}
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-blue-50 py-12 px-4">
      <div className="max-w-5xl mx-auto">
        {current && (
          <CurrentPlan
            status={status}
            busy={isCancelling || isResuming || isOpeningPortal || isChanging}
            onCancel={() => setDialog({ type: "cancel" })}
            onResume={resume}
            onCard={manageCard}
          />
        )}

        <h1 className="text-3xl font-bold text-center mb-6 text-gray-800">
          {current?.isPaid ? "Change your plan" : "Choose your plan"}
        </h1>

        {plans.length === 0 ? (
          <p className="text-center py-12 bg-white rounded-lg shadow text-gray-500">
            No plans are available right now.
          </p>
        ) : (
          <>
            <div className="flex justify-center mb-8">
              <div
                role="group"
                aria-label="Billing period"
                className="inline-flex bg-white rounded-lg shadow p-1"
              >
                {["MONTHLY", "YEARLY"].map((value) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={renewal === value}
                    onClick={() => setPickedRenewal(value)}
                    className={`px-5 py-2 text-sm rounded-md cursor-pointer pointer-coarse:min-h-11 ${
                      renewal === value ? "bg-blue-600 text-white" : "text-gray-700"
                    }`}
                  >
                    {value === "MONTHLY" ? "Monthly" : "Yearly"}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-3xl mx-auto">
              {plans.map((plan) => {
                const action = actionFor(plan);
                const isCurrent = current?.isPaid && current.id === plan.id;
                const models = (plan.aiModels || []).filter((m) => m.isAvailable);
                const price = priceOf(plan, renewal);
                return (
                  <div
                    key={plan.id}
                    className={`bg-white rounded-xl shadow-lg p-6 flex flex-col ${
                      isCurrent ? "ring-2 ring-blue-600" : ""
                    }`}
                  >
                    <h3 className="text-xl font-bold text-gray-800">{plan.name}</h3>
                    {plan.description && (
                      <p className="text-gray-600 mt-1">{plan.description}</p>
                    )}
                    <p className="mt-4 mb-6">
                      {price ? (
                        <>
                          <span className="text-3xl font-bold text-gray-900">
                            {formatPrice(price)}
                          </span>
                          <span className="text-gray-500 ml-1">
                            {renewal === "YEARLY" ? "a year" : "a month"}
                          </span>
                        </>
                      ) : (
                        <span className="text-gray-500">Not sold for this period</span>
                      )}
                    </p>

                    <ul className="space-y-3 text-gray-700 flex-1 mb-6">
                      <li className="flex gap-2">
                        <HiCheckCircle className="h-5 w-5 mt-0.5 shrink-0 text-blue-600" />
                        <span>
                          <span className="font-semibold">
                            {formatCredits(creditsOf(plan, renewal))}
                          </span>{" "}
                          credits {renewal === "YEARLY" ? "for the whole year" : "every month"}
                        </span>
                      </li>
                      <li className="flex gap-2">
                        <HiCheckCircle className="h-5 w-5 mt-0.5 shrink-0 text-blue-600" />
                        <span>
                          {models.length > 0 ? (
                            <>
                              <span className="font-semibold">{models.length} AI {models.length === 1 ? "model" : "models"}</span>
                              <span className="block text-sm text-gray-500">
                                {models.map((m) => m.name).join(", ")}
                              </span>
                            </>
                          ) : (
                            "All AI models"
                          )}
                        </span>
                      </li>
                    </ul>

                    <button
                      type="button"
                      onClick={() => choose(plan)}
                      disabled={action.disabled || workingId !== null}
                      className="w-full py-3 px-4 rounded-lg font-semibold text-white bg-blue-600 hover:bg-blue-700 cursor-pointer disabled:bg-gray-200 disabled:text-gray-600 disabled:cursor-not-allowed"
                    >
                      {workingId === plan.id ? "Please wait..." : action.label}
                    </button>
                  </div>
                );
              })}
            </div>
            <p className="mt-6 text-center text-sm text-gray-600">
              Credits start fresh at every renewal; unused plan credits do not add up.
            </p>
          </>
        )}

        <PaymentHistory userId={user?.id} />
      </div>

      {dialog?.type === "change" && (
        <Dialog
          title={
            { upgrade: `Change to ${dialog.quote.planName}?`, keep: `Keep ${dialog.quote.planName}?` }[
              dialog.quote.kind
            ] ?? `Switch to ${dialog.quote.planName} at renewal?`
          }
          confirmLabel={
            dialog.quote.kind === "upgrade" ? `Pay ${formatPrice(dialog.quote.dueToday)}` : "Confirm"
          }
          busy={isChanging}
          onClose={() => setDialog(null)}
          onConfirm={confirmDialog}
        >
          <ChangeDetails quote={dialog.quote} />
        </Dialog>
      )}
      {dialog?.type === "cancel" && current && (
        <Dialog
          title={`Cancel ${current.name}?`}
          confirmLabel="Cancel plan"
          busy={isCancelling}
          onClose={() => setDialog(null)}
          onConfirm={confirmDialog}
        >
          <p className="text-sm text-gray-700">
            You can use your plan and its credits until{" "}
            {formatDate(current.currentPeriodEnd || current.expiresAt)}. After that it ends and
            you are not charged again.
          </p>
        </Dialog>
      )}
    </div>
  );
}
