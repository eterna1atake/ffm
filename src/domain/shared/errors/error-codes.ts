/**
 * Single registry of domain error codes and their HTTP mapping.
 * The presentation layer only reads this table — it never invents status codes.
 */
export const ERROR_CATALOG = {
  // Master data / lookup
  MATERIAL_NOT_FOUND: { status: 404, message: "Material was not found in the master data." },
  ZONE_NOT_FOUND: { status: 404, message: "Zone was not found." },
  LOCATION_NOT_FOUND: { status: 404, message: "The material, container, or zone could not be found." },
  LOT_NOT_FOUND: { status: 404, message: "Lot was not found." },
  RECEIPT_NOT_FOUND: { status: 404, message: "Receipt was not found." },
  QC_ORDER_NOT_FOUND: { status: 404, message: "QC order was not found." },
  PICK_NOT_FOUND: { status: 404, message: "Pick order was not found." },
  ALLOCATION_NOT_FOUND: { status: 404, message: "Pick allocation was not found." },
  TRANSFER_NOT_FOUND: { status: 404, message: "Stock transfer was not found." },

  // QR / scanning
  INVALID_QR: { status: 400, message: "Invalid QR payload. Scan an approved WMS V1 location QR." },
  LOCATION_QR_NOT_FOUND: { status: 404, message: "Location QR code was not found or is not active." },
  LOCATION_INACTIVE: { status: 409, message: "This material, container, or zone is inactive." },
  WRONG_LOCATION: { status: 409, message: "Wrong location. Scan the assigned container and zone." },
  WRONG_LOT: { status: 409, message: "Wrong lot. Pick the assigned FEFO lot first." },

  // Validation
  VALIDATION_FAILED: { status: 400, message: "The request payload is invalid." },
  QUANTITY_INVALID: { status: 400, message: "Quantity must be a whole number greater than zero." },
  UNIT_MISMATCH: { status: 400, message: "Unit does not match the material master." },
  SUPPLIER_REQUIRED: { status: 400, message: "Supplier is required." },
  LOT_REQUIRED: { status: 400, message: "Lot number is required." },
  EXPIRY_REQUIRED: { status: 400, message: "Expiry date is required." },
  EXPIRY_INVALID: { status: 400, message: "Expiry date must be after the receiving date." },
  NOTE_TOO_LONG: { status: 400, message: "Note is longer than the allowed length." },

  // Inventory / FEFO
  INSUFFICIENT_STOCK: { status: 409, message: "There is not enough available stock." },
  FEFO_SEQUENCE_ERROR: { status: 409, message: "Complete the previous FEFO lot before continuing." },
  FEFO_PLAN_STALE: { status: 409, message: "Stock availability changed. The FEFO plan must be recalculated." },
  LOT_EXPIRED: { status: 409, message: "This lot has expired and can no longer be used." },
  ZONE_CAPACITY_EXCEEDED: { status: 409, message: "The zone does not have enough remaining capacity." },
  ZONE_FULL: { status: 409, message: "Zone full. This zone has no remaining capacity." },
  ZONE_NOT_AVAILABLE: { status: 409, message: "Zone not available. Please scan another zone." },
  QC_NOT_PASSED: { status: 409, message: "This lot has not passed QC and cannot be picked." },
  LOT_NOT_REMOVABLE: { status: 409, message: "Only expired or QC-rejected lots can be removed from inventory." },
  REMOVAL_REASON_REQUIRED: { status: 400, message: "Enter the reason for removing this stock." },
  REMOVAL_BLOCKED_BY_RESERVATION: {
    status: 409,
    message: "These units are reserved for a pick or transfer. Cancel that first, then remove the stock.",
  },
  OVER_PICK: { status: 409, message: "The confirmed quantity is greater than the allocated quantity." },
  SHORT_PICK_REASON_REQUIRED: { status: 400, message: "Enter a reason when the picked quantity is short." },
  VERIFICATION_REQUIRED: { status: 409, message: "Verify the zone and lot before confirming." },
  ZONE_VERIFICATION_REQUIRED: { status: 409, message: "Scan the assigned zone QR before entering the lot number." },

  // Workflow / state machine
  RECEIPT_IN_PROGRESS: { status: 409, message: "Complete or cancel the active receiving session before starting another." },
  RECEIPT_LOCKED: { status: 409, message: "This receipt has already been completed or cancelled." },
  RESERVATION_EXPIRED: { status: 409, message: "The reservation expired. Please scan the location QR again." },
  INVALID_STATE_TRANSITION: { status: 409, message: "This action is not allowed in the current state." },
  QC_ORDER_STATUS_CONFLICT: { status: 409, message: "The QC order is not in a state that supports this action." },
  MANDATORY_TEST_INCOMPLETE: { status: 409, message: "Mandatory inspection items are incomplete." },
  BLOCKING_TEST_FAILED: { status: 409, message: "A blocking inspection test failed." },
  RESULT_OUT_OF_SPEC: { status: 409, message: "A result is outside the specification." },
  RESULT_INVALID: { status: 400, message: "An inspection result value is invalid." },
  EXPIRED_LOT_CANNOT_PASS: { status: 409, message: "Expired stock cannot pass QC or become FEFO ready." },
  ACTIVE_PICK_RESERVATION_CONFLICT: { status: 409, message: "This lot is reserved for picking and cannot change QC status." },

  // Concurrency / idempotency
  OPTIMISTIC_LOCK_FAILURE: { status: 409, message: "This record changed while you were working on it. Reload and try again." },
  IDEMPOTENCY_CONFLICT: { status: 409, message: "This idempotency key was already used with a different payload." },
  IDEMPOTENCY_KEY_REQUIRED: { status: 400, message: "An Idempotency-Key header is required for this operation." },
  IDEMPOTENT_REQUEST_IN_FLIGHT: { status: 409, message: "An identical request is still being processed." },

  // Auth
  AUTHENTICATION_REQUIRED: { status: 401, message: "Authentication is required." },
  INSPECTOR_PERMISSION_REQUIRED: { status: 403, message: "Your role is not allowed to perform this QC action." },
  FORBIDDEN_ROLE: { status: 403, message: "Your role is not allowed to perform this action." },

  // Fallback
  INTERNAL_ERROR: { status: 500, message: "Unexpected error. Please try again." },
} as const satisfies Record<string, { status: number; message: string }>;

export type ErrorCode = keyof typeof ERROR_CATALOG;

export function httpStatusFor(code: ErrorCode) {
  return ERROR_CATALOG[code].status;
}

export function defaultMessageFor(code: ErrorCode) {
  return ERROR_CATALOG[code].message;
}
