import { createRequest } from "../../utils/httpClient";
import { readToken } from "./index";

interface Response<T> { data: T }
export type ActionStatus = "pending" | "approved" | "rejected";
export interface ActionProposal {
  id: string; actionType: string; title: string; summary: string; deviceCode?: string;
  roleName?: string; groupName?: string;
  payload: Record<string, string | string[]>; status: ActionStatus; result?: Record<string, string>;
}
export interface BusinessRecord {
  id: string; title?: string; summary?: string; content?: string; reason?: string; deviceCode?: string;
  requester?: string; roleId?: string; groupId?: string; roleName?: string; groupName?: string;
  createdAt?: string; updatedAt?: string; priority?: string; severity?: string; status?: string;
}
export interface NavigationCard { title: string; path: string; query: Record<string, string> }
export type RecordKind = "workorders" | "notices" | "access-requests";
const request = createRequest("/api/thesis", () => `Bearer ${readToken() ?? ""}`, 10000);
export const getProposal = async (id: string, signal?: AbortSignal) =>
  (await request.get<Response<ActionProposal>>(`/actions/${encodeURIComponent(id)}`, { signal })).data.data;
export const decideProposal = async (id: string, decision: "approve" | "reject") =>
  (await request.post<Response<ActionProposal>>(`/actions/${encodeURIComponent(id)}/${decision}`)).data.data;
export const getBusinessRecords = async (kind: RecordKind, signal?: AbortSignal) =>
  (await request.get<Response<BusinessRecord[]>>(`/${kind}`, { signal })).data.data;
export const reviewAccessRequest = async (id: string, decision: "approved" | "rejected") =>
  (await request.post<Response<{ status: ActionStatus }>>(`/access-requests/${encodeURIComponent(id)}/decision`, { decision })).data.data;
