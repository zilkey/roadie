"use client";
import { BookingLayout } from "@/components/booking/BookingNav";

/** Contacts sit in Booking's Places group, so they keep the Booking sub-nav beside them (admins; BookingLayout passes members through). */
export default function Layout({ children }: LayoutProps<"/artists/[slug]/contacts">) {
  return <BookingLayout>{children}</BookingLayout>;
}
