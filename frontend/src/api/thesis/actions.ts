import { createRequest } from "../../utils/httpClient";
import { attachAuthRefresh, readToken } from "./auth";

interface Response<T> { data: T }
export type ActionStatus = "pending" | "approved" | "rejected";
export type WorkorderStatus = "open" | "in_progress" | "closed";
export type WorkorderPriority = "low" | "medium" | "high" | "urgent";
export type NoticeSeverity = "info" | "warning" | "important";

export interface ActionProposal {
  id: string; actionType: string; title: string; summary: string; deviceCode?: string;
  roleName?: string; groupName?: string;
  payload: Record<string, string | string[]>; status: ActionStatus; result?: Record<string, string>;
}
export interface BusinessRecord {
  id: string; title?: string; summary?: string; content?: string; reason?: string; deviceCode?: string;
  alertId?: string; checklist?: string[]; completionNote?: string; author?: string; createdBy?: string;
  requester?: string; roleId?: string; groupId?: string; roleName?: string; groupName?: string;
  reviewedBy?: string; reviewedAt?: string;
  createdAt?: string; updatedAt?: string; priority?: string; severity?: string; status?: string;
}
export interface NavigationCard { title: string; path: string; query: Record<string, string> }
export type RecordKind = "workorders" | "notices" | "access-requests";
export interface AccessRequestOptions {
  groupRoles: Array<{ groupId: string; groupName: string; roleId: string; roleName: string }>;
  devices: Array<{ code: string; name: string; area: string }>;
}

const request = createRequest("/api/thesis", () => {
  const token = readToken();
  return token ? `Bearer ${token}` : "";
}, 10000, { "X-Client-Type": "web" });
attachAuthRefresh(request);

export const getProposal = async (id: string, signal?: AbortSignal) =>
  (await request.get<Response<ActionProposal>>(`/actions/${encodeURIComponent(id)}`, { signal })).data.data;
export const decideProposal = async (id: string, decision: "approve" | "reject") =>
  (await request.post<Response<ActionProposal>>(`/actions/${encodeURIComponent(id)}/${decision}`)).data.data;
export const getBusinessRecords = async (kind: RecordKind, signal?: AbortSignal) =>
  (await request.get<Response<BusinessRecord[]>>(`/${kind}`, { signal })).data.data;
export const reviewAccessRequest = async (id: string, decision: "approved" | "rejected") =>
  (await request.post<Response<{ status: ActionStatus }>>(`/access-requests/${encodeURIComponent(id)}/decision`, { decision })).data.data;

export const createWorkorder = async (payload: {
  deviceCode: string; alertId?: string; title: string; summary: string; priority: WorkorderPriority; checklist?: string[];
}) => (await request.post<Response<{ workorderId: string; status: WorkorderStatus }>>("/workorders", payload)).data.data;

export const updateWorkorderStatus = async (id: string, deviceCode: string, status: WorkorderStatus, note?: string) =>
  (await request.patch<Response<{ workorderId: string; status: WorkorderStatus }>>(`/workorders/${encodeURIComponent(id)}`, { deviceCode, status, note })).data.data;

export const closeAlert = async (id: string, note: string) =>
  (await request.post<Response<{ status: "resolved"; note: string }>>(`/alerts/${encodeURIComponent(id)}/close`, { note })).data.data;

export const publishNotice = async (payload: {
  groupId?: string; deviceCode?: string; title: string; content: string; severity: NoticeSeverity;
}) => (await request.post<Response<{ noticeId: string }>>("/notices", payload)).data.data;

export const getAccessRequestOptions = async () =>
  (await request.get<Response<AccessRequestOptions>>("/access-requests/options")).data.data;

export const submitAccessRequest = async (payload: {
  groupId?: string; deviceCode?: string; roleId: string; reason: string;
}) => (await request.post<Response<{ requestId: string; status: string }>>("/access-requests", payload)).data.data;
