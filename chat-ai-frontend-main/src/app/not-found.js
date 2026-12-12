import Link from "next/link";

export default function NotFound() {
  return (
    <main className="min-h-[calc(100dvh-64px)] flex items-center justify-center bg-gradient-to-br from-blue-50 to-indigo-100 p-4">
      <div className="w-full max-w-md p-8 bg-white rounded-2xl shadow-xl text-center">
        <p className="text-5xl font-bold text-blue-600">404</p>
        <h1 className="mt-3 text-2xl font-bold text-gray-800">Page not found</h1>
        <p className="mt-2 text-gray-600">
          The page you are looking for does not exist or has moved.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex items-center justify-center min-h-11 px-6 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700 transition-colors"
        >
          Go to home
        </Link>
      </div>
    </main>
  );
}
