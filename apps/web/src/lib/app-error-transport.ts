import { AppError, type AppErrorCode, isAppError } from "@sellbridge/shared/errors";
import { createSerializationAdapter } from "@tanstack/react-router";

interface TransportedAppError {
  code: AppErrorCode;
  message: string;
}

/**
 * Carries an `AppError` from a server function to the browser as an `AppError`. Without it the
 * transport keeps only the message, so the browser could not tell "signed out" from any other
 * refusal. Only the code and the message we wrote for the person cross: never the cause, the
 * stack or the details.
 */
export const appErrorTransport = createSerializationAdapter({
  key: "sellbridge-app-error",
  test: (value: unknown): value is AppError => isAppError(value),
  toSerializable: (error: AppError): TransportedAppError => ({
    code: error.code,
    message: error.userMessage,
  }),
  fromSerializable: (value: TransportedAppError): AppError =>
    new AppError(value.code, value.message),
});
