import { legacyValidationRetiredResponse, optionsResponse } from "@/lib/license-api";

export function OPTIONS() {
  return optionsResponse();
}

export function GET() {
  return legacyValidationRetiredResponse();
}

export function POST() {
  return legacyValidationRetiredResponse();
}
