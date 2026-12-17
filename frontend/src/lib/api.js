import axios from "axios";
import { handleLocalRequest } from "./localBackend";

const BACKEND_URL = (process.env.REACT_APP_BACKEND_URL || "").trim().replace(/\/+$/, "");
const API = BACKEND_URL ? `${BACKEND_URL}/api` : "";

export const api = axios.create({
  baseURL: API,
  timeout: 12000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("sf_token") || "";
  if (token) config.headers.Authorization = `Bearer ${token}`;

  // Route requests to built-in local backend when no external server is configured
  if (!BACKEND_URL || token.startsWith("local:")) {
    config.adapter = async (cfg) => {
      const res = await handleLocalRequest(cfg.method || "GET", cfg.url || "", cfg.data, cfg.params);
      return {
        data: res.data,
        status: 200,
        statusText: "OK",
        headers: {},
        config: cfg,
      };
    };
  }
  return config;
});

api.interceptors.response.use(
  (r) => r,
  (e) => {
    if (e?.response?.status === 401) {
      localStorage.removeItem("sf_token");
      localStorage.removeItem("sf_user");
      if (!window.location.pathname.includes("/login"))
        window.location.href = "/login";
    }
    return Promise.reject(e);
  }
);
