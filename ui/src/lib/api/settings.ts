import { queryOptions } from "@tanstack/react-query";
import { apiRequest } from "./client";
import { queryKeys } from "./query-keys";
import type {
  EndpointConfig,
  EndpointConfigUpdate,
  ModelMappingsResponse,
  ModelMappingsUpdate,
  PromptFilterConfig,
  PromptFilterUpdate,
  ProxyConfig,
  ProxyConfigUpdate,
  Settings,
  SettingsPatch,
  SuccessResponse,
  ThinkingConfig,
  ThinkingConfigUpdate,
  UpstreamConfig,
  UpstreamConfigUpdate,
} from "./types";

function getSettings(): Promise<Settings> {
  return apiRequest("/settings");
}

export function settingsQuery() {
  return queryOptions({ queryKey: queryKeys.settings.general(), queryFn: getSettings });
}

export function updateSettings(patch: SettingsPatch): Promise<SuccessResponse> {
  return apiRequest("/settings", { method: "POST", body: patch });
}

function getThinkingConfig(): Promise<ThinkingConfig> {
  return apiRequest("/thinking");
}

export function thinkingQuery() {
  return queryOptions({ queryKey: queryKeys.settings.thinking(), queryFn: getThinkingConfig });
}

// Not a patch: the server writes all three fields on every call.
export function updateThinkingConfig(body: ThinkingConfigUpdate): Promise<SuccessResponse> {
  return apiRequest("/thinking", { method: "POST", body });
}

async function getModelMappings(): Promise<ModelMappingsResponse> {
  const res = await apiRequest<ModelMappingsResponse>("/model-mappings");
  return { mappings: res.mappings ?? [] };
}

export function modelMappingsQuery() {
  return queryOptions({ queryKey: queryKeys.settings.modelMappings(), queryFn: getModelMappings });
}

export function updateModelMappings(body: ModelMappingsUpdate): Promise<SuccessResponse> {
  return apiRequest("/model-mappings", { method: "POST", body });
}

function getEndpointConfig(): Promise<EndpointConfig> {
  return apiRequest("/endpoint");
}

export function endpointQuery() {
  return queryOptions({ queryKey: queryKeys.settings.endpoint(), queryFn: getEndpointConfig });
}

export function updateEndpointConfig(body: EndpointConfigUpdate): Promise<SuccessResponse> {
  return apiRequest("/endpoint", { method: "POST", body });
}

function getUpstreamConfig(): Promise<UpstreamConfig> {
  return apiRequest("/upstream");
}

export function upstreamQuery() {
  return queryOptions({ queryKey: queryKeys.settings.upstream(), queryFn: getUpstreamConfig });
}

export function updateUpstreamConfig(body: UpstreamConfigUpdate): Promise<SuccessResponse> {
  return apiRequest("/upstream", { method: "POST", body });
}

function getProxyConfig(): Promise<ProxyConfig> {
  return apiRequest("/proxy");
}

export function proxyQuery() {
  return queryOptions({ queryKey: queryKeys.settings.proxy(), queryFn: getProxyConfig });
}

export function updateProxyConfig(body: ProxyConfigUpdate): Promise<SuccessResponse> {
  return apiRequest("/proxy", { method: "POST", body });
}

async function getPromptFilter(): Promise<PromptFilterConfig> {
  const res = await apiRequest<PromptFilterConfig>("/prompt-filter");
  return { ...res, rules: res.rules ?? [] };
}

export function promptFilterQuery() {
  return queryOptions({ queryKey: queryKeys.settings.promptFilter(), queryFn: getPromptFilter });
}

export function updatePromptFilter(body: PromptFilterUpdate): Promise<SuccessResponse> {
  return apiRequest("/prompt-filter", { method: "POST", body });
}

export function resetStats(): Promise<SuccessResponse> {
  return apiRequest("/stats/reset", { method: "POST" });
}
