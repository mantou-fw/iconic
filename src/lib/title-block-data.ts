import { z } from "zod";

export const titleBlockSchema = z.object({
  company: z.string(),
  address: z.string(),
  cityStateZip: z.string(),
  phone: z.string(),
  website: z.string(),
  client: z.string(),
  project: z.string(),
  projectNumber: z.string(),
  title: z.string(),
  description: z.string(),
  projectManager: z.string(),
  drawnBy: z.string(),
  checkedBy: z.string(),
  date: z.string(),
  revised: z.string(),
  rev: z.string(),
  scale: z.string(),
  page: z.string(),
  notice: z.string(),
});
export type TitleBlockData = z.infer<typeof titleBlockSchema>;

export const makeTitleBlockData = (): TitleBlockData => ({
  company: "COMPANY NAME",
  address: "Company Address",
  cityStateZip: "City, State  ZIP",
  phone: "+1 (000) 000-0000",
  website: "company.com",

  client: "",
  project: "",
  projectNumber: "",

  title: "AV SYSTEM SCHEMATIC",
  description: "Headend / Rack Schematics",

  projectManager: "",
  drawnBy: "",
  checkedBy: "",

  date: new Date().toISOString().slice(0, 10),
  revised: "",
  rev: "A",
  scale: "NONE",
  page: "1 OF 1",

  notice:
    "This drawing is the property of the company named above. It may not be reproduced, altered or disclosed without written permission.",
});
