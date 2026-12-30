export type HumanVerificationMode = "off" | "risk" | "always";

// Mode and any risk decision belong to the server, never to the submitted form.
export interface HumanVerification {
  readonly mode: HumanVerificationMode;
  verify(input: {
    action: "registration-code" | "register";
    ip: string;
    token?: string;
  }): Promise<boolean>;
}

export const disabledHumanVerification: HumanVerification = Object.freeze({
  mode: "off",
  verify: async () => true,
});
