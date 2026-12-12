import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import ClientSideLayout from "./components/ClientSideLayout";
import { ReduxProvider } from "@/redux/provider";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata = {
  title: "LLM Chat",
  description: "LLM chat web application",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body
      // className={`${geistSans.variable} ${geistMono.variable} antialiased`}
      >
        <ReduxProvider>
          <ClientSideLayout>{children}</ClientSideLayout>
        </ReduxProvider>
      </body>
    </html>
  );
}
