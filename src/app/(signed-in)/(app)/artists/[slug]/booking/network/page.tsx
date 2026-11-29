"use client";
import { AdminOnly } from "@/components/Guard";
import { BandNetworkPage } from "@/components/booking/BandNetwork";

export default function Page() { return <AdminOnly><BandNetworkPage /></AdminOnly>; }
