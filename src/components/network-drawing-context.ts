import { createContext } from "react";
import type { NetworkPlan } from "@/lib/network-plan";
import type { PortRef } from "@/lib/switch-schedule";

export const NetworkDrawingContext = createContext<{
  locatedPort?: PortRef;
  getNetworks?: () => NetworkPlan["networks"];
  openPort?: (port: PortRef) => void;
}>({});
