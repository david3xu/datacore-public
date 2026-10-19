export interface FileContentRule {
  readonly description: string;
  readonly forbidden?: readonly RegExp[];
  readonly requiredImport?: string;
  readonly requiredText?: string;
}
