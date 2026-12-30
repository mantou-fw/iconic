import { createContext } from "react";
import type { PortRef } from "@/lib/switch-schedule";

export const NetworkDrawingContext = createContext<{
  locatedPort?: PortRef;
  openPort?: (port: PortRef) => void;
}>({});
