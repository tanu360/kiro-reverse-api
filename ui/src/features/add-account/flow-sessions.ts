import { cancelMicrosoftSso } from "@/lib/api/auth-flows";

export class FlowSessions {
  generation = 0;
  microsoftSessionId = "";
  microsoftSelectionId = "";
  builderIdSession = "";
  builderIdTimer: ReturnType<typeof setTimeout> | null = null;
  iamSession = "";

  isCurrent(generation: number): boolean {
    return generation === this.generation;
  }

  stopBuilderId(): void {
    if (this.builderIdTimer) clearTimeout(this.builderIdTimer);
    this.builderIdTimer = null;
    this.builderIdSession = "";
  }

  cancelMicrosoft(): void {
    const sessionId = this.microsoftSessionId;
    const selectionId = this.microsoftSelectionId;
    this.microsoftSessionId = "";
    this.microsoftSelectionId = "";
    if (sessionId || selectionId) void cancelMicrosoftSso({ sessionId, selectionId });
  }

  reset({ cancelMicrosoft = true }: { cancelMicrosoft?: boolean } = {}): void {
    if (cancelMicrosoft) this.cancelMicrosoft();
    this.microsoftSessionId = "";
    this.microsoftSelectionId = "";
    this.stopBuilderId();
    this.iamSession = "";
    this.generation += 1;
  }
}
