export const documentTypes = ["word", "sheet", "slide", "mind", "board", "python"] as const;
export type FileType = (typeof documentTypes)[number] | "folder";
export type FileItem = {
  mode?: "local" | "cloud" | "collab";
  id: string;
  team_id: string;
  owner_id: string;
  parent_id: string | null;
  name: string;
  type: FileType;
  engine: "native" | "office";
  preview: any;
  created_at: string;
  updated_at: string;
  deleted: boolean;
  favorite: boolean;
  permission?: "edit" | "view";
  hasOriginal: boolean;
};
export type User = { id: string; name: string; email: string; demo: boolean; avatar?: string };
export type Team = { id: string; name: string; role: string };
export type Session = {
  user: User;
  teams: Team[];
  office: boolean;
  demoEnabled: boolean;
  storageLimitLabel?: string;
  storage?: { usedBytes: number; limitBytes: number; usedLabel: string; limitLabel: string };
};
