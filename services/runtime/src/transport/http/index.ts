import { errorMessage } from "@datacore/workspace-tooling/error-message";
import { PermanentError } from "../../platform/errors/index.js";
import { toErrorResponse } from "../../platform/http/index.js";
import { log } from "../../platform/logging/index.js";
import {
  assertRequiredScopes,
  type AuthenticatedRequestIdentity,
} from "../../platform/identity/index.js";
import { dispatchHttpRequest } from "./dispatch.js";
import {
  matchRoute,
  type HttpHandlerDependencies,
} from "./routing.js";

export { type HttpHandlerDependencies } from "./routing.js";

const RUNTIME_STARTED_AT_MS = Date.now();

export function createHttpHandler(
  dependencies: HttpHandlerDependencies,
): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);

    try {
      const matched = matchRoute(request, url);
      if (!matched) {
        throw new PermanentError("Route not found.", 404, {
          method: request.method,
          path: url.pathname,
        });
      }

      const requiresAuth = matched.entry.authenticated !== false;
      let identity: AuthenticatedRequestIdentity | undefined;
      if (requiresAuth) {
        identity = await dependencies.identityService.authenticateRequest(request);
        if (matched.entry.requiredScopes) {
          assertRequiredScopes(identity, matched.entry.requiredScopes);
        }
      }

      return await dispatchHttpRequest(matched.entry.handler, {
        request,
        deps: dependencies,
        identity,
        pathParam: matched.pathParam,
        runtimeStartedAtMs: RUNTIME_STARTED_AT_MS,
      });
    } catch (error) {
      const status = (error as { status?: number }).status ?? 500;
      const errorClass = (error as { name?: string }).name ?? "UnknownError";
      const message = errorMessage(error);
      const level = status >= 500 ? "error" : "warn";
      log[level]("http_request_failed", {
        method: request.method,
        path: url.pathname,
        status,
        error_class: errorClass,
        message,
      });
      return toErrorResponse(error);
    }
  };
}
