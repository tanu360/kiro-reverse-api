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

  startIam(sessionId: string): void {
    this.iamSession = sessionId;
  }

  endIam(): void {
    this.iamSession = "";
  }

  startBuilderId(sessionId: string): void {
    this.stopBuilderId();
    this.builderIdSession = sessionId;
  }

  pollBuilderIdAfter(delayMs: number, poll: () => void): void {
    this.builderIdTimer = setTimeout(() => {
      this.builderIdTimer = null;
      poll();
    }, delayMs);
  }

  stopBuilderId(): void {
    if (this.builderIdTimer) clearTimeout(this.builderIdTimer);
    this.builderIdTimer = null;
    this.builderIdSession = "";
  }

  startMicrosoft(sessionId: string): void {
    this.microsoftSessionId = sessionId;
  }

  selectMicrosoftProfile(selectionId: string): void {
    this.microsoftSelectionId = selectionId;
  }

  endMicrosoft(): void {
    this.microsoftSessionId = "";
    this.microsoftSelectionId = "";
  }

  cancelMicrosoft(): void {
    const sessionId = this.microsoftSessionId;
    const selectionId = this.microsoftSelectionId;
    this.endMicrosoft();
    if (sessionId || selectionId) void cancelMicrosoftSso({ sessionId, selectionId });
  }

  reset({ cancelMicrosoft = true }: { cancelMicrosoft?: boolean } = {}): void {
    if (cancelMicrosoft) this.cancelMicrosoft();
    else this.endMicrosoft();
    this.stopBuilderId();
    this.endIam();
    this.generation += 1;
  }
}
