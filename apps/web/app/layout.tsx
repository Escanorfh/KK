import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "نظام تسجيل أذونات الصرف",
  description: "نظام رقمي لتسجيل ومتابعة المواد والمعدات الخارجة من بوابة المؤسسة",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
