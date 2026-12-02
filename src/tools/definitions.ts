/**
 * Tool metadata: name, title, description and input JSON Schema of every tool.
 *
 * Ported verbatim from the Python implementation (wise-mcp 0.2.0) so that MCP clients see the
 * same contract. The schemas are also what validate.ts enforces. parity.test.ts compares this
 * file with the live tools/list of the Python server.
 */

import type { JsonSchema } from "../validate.js";

export interface ToolDefinition {
  title: string;
  description: string;
  inputSchema: JsonSchema;
}

export const TOOL_DEFINITIONS: Readonly<Record<string, ToolDefinition>> = {
  "get_permissions": {
    "title": "Show effective permissions",
    "description": "Show this server's effective permission policy: enabled/denied scopes, registered tools,\nallowlists and amount caps. Purely local, no API call.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "title": "get_permissionsArguments"
    }
  },
  "list_profiles": {
    "title": "List profiles",
    "description": "List the Wise profiles (PERSONAL / BUSINESS) the token can access.\nGET /v2/profiles. Filtered by WISE_ALLOWED_PROFILE_IDS when set.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "title": "list_profilesArguments"
    }
  },
  "get_profile": {
    "title": "Get profile",
    "description": "Get full details of one profile. GET /v2/profiles/{profileId}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        }
      },
      "required": [
        "profile_id"
      ],
      "title": "get_profileArguments"
    }
  },
  "get_current_user": {
    "title": "Get current user",
    "description": "Get the user that owns the API token. GET /v1/me.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "title": "get_current_userArguments"
    }
  },
  "list_balances": {
    "title": "List balances",
    "description": "List multi-currency balances and jars. GET /v4/profiles/{profileId}/balances.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "types": {
          "default": [
            "STANDARD",
            "SAVINGS"
          ],
          "description": "STANDARD = currency balances, SAVINGS = jars.",
          "items": {
            "enum": [
              "STANDARD",
              "SAVINGS"
            ],
            "type": "string"
          },
          "title": "Types",
          "type": "array"
        }
      },
      "required": [
        "profile_id"
      ],
      "title": "list_balancesArguments"
    }
  },
  "get_balance": {
    "title": "Get balance",
    "description": "Get one balance or jar. GET /v4/profiles/{profileId}/balances/{balanceId}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "balance_id": {
          "description": "Balance id (use list_balances).",
          "exclusiveMinimum": 0,
          "title": "Balance Id",
          "type": "integer"
        }
      },
      "required": [
        "profile_id",
        "balance_id"
      ],
      "title": "get_balanceArguments"
    }
  },
  "get_total_funds": {
    "title": "Get total funds",
    "description": "Total worth / available / cash of all balances, expressed in one currency.\nGET /v1/profiles/{profileId}/total-funds/{currency}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Currency",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "currency"
      ],
      "title": "get_total_fundsArguments"
    }
  },
  "get_balance_capacity": {
    "title": "Get balance deposit limit",
    "description": "Regulatory deposit limit for a balance currency, if any.\nGET /v1/profiles/{profileId}/balance-capacity.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Currency",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "currency"
      ],
      "title": "get_balance_capacityArguments"
    }
  },
  "get_account_details": {
    "title": "Get bank account details",
    "description": "Bank coordinates (IBAN, sort code, ACH routing/account, SWIFT...) per currency.\nOnly ACTIVE entries are real, usable details; AVAILABLE ones are not opened yet.\nGET /v1/profiles/{profileId}/account-details.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "include_not_opened": {
          "default": false,
          "description": "Also list currencies that could be opened (no usable numbers).",
          "title": "Include Not Opened",
          "type": "boolean"
        }
      },
      "required": [
        "profile_id"
      ],
      "title": "get_account_detailsArguments"
    }
  },
  "list_account_details_orders": {
    "title": "List account details orders",
    "description": "Status of requests to open bank details for a currency.\nGET /v3/profiles/{profileId}/account-details-orders.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Currency",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "currency"
      ],
      "title": "list_account_details_ordersArguments"
    }
  },
  "get_multi_currency_account": {
    "title": "Get multi-currency account",
    "description": "Multi-currency account status plus the currencies that can be held and received.\nGET /v4/profiles/{profileId}/multi-currency-account and\nGET /v2/borderless-accounts-configuration/profiles/{profileId}/(available|payin)-currencies.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        }
      },
      "required": [
        "profile_id"
      ],
      "title": "get_multi_currency_accountArguments"
    }
  },
  "list_activities": {
    "title": "List activities",
    "description": "Activity feed: card payments, transfers, conversions, incoming payments, fees...\nPaginated with `cursor`. GET /v1/profiles/{profileId}/activities.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "monetary_resource_type": {
          "anyOf": [
            {
              "pattern": "^[A-Z_]{3,40}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Filter by type: ACCRUAL_CHARGE, ACQUIRING_PAYMENT, ASSETS_WITHDRAWAL, BALANCE_CASHBACK, BALANCE_INTEREST, BALANCE_TRANSACTION, BANK_DETAILS_ORDER, BATCH_TRANSFER, CARD_CASHBACK, CARD_ORDER, CARD_TRANSACTION, DIRECT_DEBIT_TRANSACTION, TRANSFER, ...",
          "title": "Monetary Resource Type"
        },
        "status": {
          "anyOf": [
            {
              "enum": [
                "REQUIRES_ATTENTION",
                "IN_PROGRESS",
                "UPCOMING",
                "COMPLETED",
                "CANCELLED"
              ],
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Status"
        },
        "since": {
          "anyOf": [
            {
              "description": "ISO 8601 date or date-time, e.g. 2026-01-31 or 2026-01-31T00:00:00Z.",
              "pattern": "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Since"
        },
        "until": {
          "anyOf": [
            {
              "description": "ISO 8601 date or date-time, e.g. 2026-01-31 or 2026-01-31T00:00:00Z.",
              "pattern": "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Until"
        },
        "cursor": {
          "anyOf": [
            {
              "maxLength": 500,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "`cursor` from a previous page.",
          "title": "Cursor"
        },
        "size": {
          "default": 20,
          "maximum": 100,
          "minimum": 1,
          "title": "Size",
          "type": "integer"
        }
      },
      "required": [
        "profile_id"
      ],
      "title": "list_activitiesArguments"
    }
  },
  "get_balance_statement": {
    "title": "Get balance statement",
    "description": "Balance statement (JSON) for a period of at most 469 days.\nSCA protected for profiles outside US/AU/NZ/SG/CA/MY: set WISE_SCA_PRIVATE_KEY_PATH.\nGET /v1/profiles/{profileId}/balance-statements/{balanceId}/statement.json.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "balance_id": {
          "description": "Balance id (use list_balances).",
          "exclusiveMinimum": 0,
          "title": "Balance Id",
          "type": "integer"
        },
        "currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Currency",
          "type": "string"
        },
        "interval_start": {
          "description": "ISO 8601 date or date-time, e.g. 2026-01-31 or 2026-01-31T00:00:00Z.",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
          "title": "Interval Start",
          "type": "string"
        },
        "interval_end": {
          "description": "ISO 8601 date or date-time, e.g. 2026-01-31 or 2026-01-31T00:00:00Z.",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
          "title": "Interval End",
          "type": "string"
        },
        "statement_type": {
          "default": "COMPACT",
          "enum": [
            "COMPACT",
            "FLAT"
          ],
          "title": "Statement Type",
          "type": "string"
        },
        "locale": {
          "default": "en",
          "pattern": "^[a-z]{2}$",
          "title": "Locale",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "balance_id",
        "currency",
        "interval_start",
        "interval_end"
      ],
      "title": "get_balance_statementArguments"
    }
  },
  "list_transfers": {
    "title": "List transfers",
    "description": "Transfer history. GET /v1/transfers.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "status": {
          "anyOf": [
            {
              "pattern": "^[a-z_,]{3,200}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "e.g. outgoing_payment_sent, funds_refunded",
          "title": "Status"
        },
        "created_date_start": {
          "anyOf": [
            {
              "description": "ISO 8601 date or date-time, e.g. 2026-01-31 or 2026-01-31T00:00:00Z.",
              "pattern": "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Created Date Start"
        },
        "created_date_end": {
          "anyOf": [
            {
              "description": "ISO 8601 date or date-time, e.g. 2026-01-31 or 2026-01-31T00:00:00Z.",
              "pattern": "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Created Date End"
        },
        "limit": {
          "default": 20,
          "maximum": 200,
          "minimum": 1,
          "title": "Limit",
          "type": "integer"
        },
        "offset": {
          "default": 0,
          "minimum": 0,
          "title": "Offset",
          "type": "integer"
        }
      },
      "required": [
        "profile_id"
      ],
      "title": "list_transfersArguments"
    }
  },
  "get_transfer": {
    "title": "Get transfer",
    "description": "Transfer details and status. GET /v1/transfers/{transferId}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "transfer_id": {
          "description": "Transfer id (use list_transfers).",
          "exclusiveMinimum": 0,
          "title": "Transfer Id",
          "type": "integer"
        }
      },
      "required": [
        "transfer_id"
      ],
      "title": "get_transferArguments"
    }
  },
  "list_transfer_payments": {
    "title": "List transfer payments",
    "description": "Pay-ins recorded for a transfer. GET /v1/transfers/{transferId}/payments.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "transfer_id": {
          "description": "Transfer id (use list_transfers).",
          "exclusiveMinimum": 0,
          "title": "Transfer Id",
          "type": "integer"
        }
      },
      "required": [
        "transfer_id"
      ],
      "title": "list_transfer_paymentsArguments"
    }
  },
  "get_delivery_estimate": {
    "title": "Get delivery estimate",
    "description": "Estimated delivery date of a transfer. GET /v1/delivery-estimates/{transferId}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "transfer_id": {
          "description": "Transfer id (use list_transfers).",
          "exclusiveMinimum": 0,
          "title": "Transfer Id",
          "type": "integer"
        }
      },
      "required": [
        "transfer_id"
      ],
      "title": "get_delivery_estimateArguments"
    }
  },
  "list_recipients": {
    "title": "List recipients",
    "description": "Saved recipient accounts of a profile, paginated.\nGET /v2/accounts?profileId=... (replaces the deprecated GET /v1/accounts).",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "currency": {
          "anyOf": [
            {
              "description": "ISO 4217 currency code, e.g. EUR.",
              "pattern": "^[A-Z]{3}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Currency"
        },
        "size": {
          "default": 20,
          "description": "Page size.",
          "maximum": 100,
          "minimum": 1,
          "title": "Size",
          "type": "integer"
        },
        "seek_position": {
          "anyOf": [
            {
              "exclusiveMinimum": 0,
              "type": "integer"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "`next_seek_position` from a previous page.",
          "title": "Seek Position"
        }
      },
      "required": [
        "profile_id"
      ],
      "title": "list_recipientsArguments"
    }
  },
  "get_recipient": {
    "title": "Get recipient",
    "description": "One recipient account. GET /v2/accounts/{accountId}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "recipient_id": {
          "description": "Recipient account id (use list_recipients).",
          "exclusiveMinimum": 0,
          "title": "Recipient Id",
          "type": "integer"
        }
      },
      "required": [
        "recipient_id"
      ],
      "title": "get_recipientArguments"
    }
  },
  "get_account_requirements": {
    "title": "Get recipient account requirements",
    "description": "Fields required to create a recipient for a currency route. GET /v1/account-requirements.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "source_currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Source Currency",
          "type": "string"
        },
        "target_currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Target Currency",
          "type": "string"
        },
        "source_amount": {
          "exclusiveMinimum": 0,
          "title": "Source Amount",
          "type": "number"
        }
      },
      "required": [
        "source_currency",
        "target_currency",
        "source_amount"
      ],
      "title": "get_account_requirementsArguments"
    }
  },
  "get_exchange_rate": {
    "title": "Get exchange rate",
    "description": "Wise mid-market rate now, or at a past `time`. GET /v1/rates.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "source": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Source",
          "type": "string"
        },
        "target": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Target",
          "type": "string"
        },
        "time": {
          "anyOf": [
            {
              "description": "ISO 8601 date or date-time, e.g. 2026-01-31 or 2026-01-31T00:00:00Z.",
              "pattern": "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Time"
        }
      },
      "required": [
        "source",
        "target"
      ],
      "title": "get_exchange_rateArguments"
    }
  },
  "get_rate_history": {
    "title": "Get exchange rate history",
    "description": "Historical rates over a period, grouped by day/hour/minute. GET /v1/rates?from&to&group.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "source": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Source",
          "type": "string"
        },
        "target": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Target",
          "type": "string"
        },
        "start": {
          "description": "ISO 8601 date or date-time, e.g. 2026-01-31 or 2026-01-31T00:00:00Z.",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
          "title": "Start",
          "type": "string"
        },
        "end": {
          "description": "ISO 8601 date or date-time, e.g. 2026-01-31 or 2026-01-31T00:00:00Z.",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
          "title": "End",
          "type": "string"
        },
        "group": {
          "default": "day",
          "enum": [
            "day",
            "hour",
            "minute"
          ],
          "title": "Group",
          "type": "string"
        }
      },
      "required": [
        "source",
        "target",
        "start",
        "end"
      ],
      "title": "get_rate_historyArguments"
    }
  },
  "list_currencies": {
    "title": "List currencies",
    "description": "Currencies supported by Wise. GET /v1/currencies.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "title": "list_currenciesArguments"
    }
  },
  "compare_prices": {
    "title": "Compare transfer prices",
    "description": "Price estimate: Wise vs. banks/providers for sending an amount. Creates nothing.\nGET /v4/comparisons.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "source_currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Source Currency",
          "type": "string"
        },
        "target_currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Target Currency",
          "type": "string"
        },
        "send_amount": {
          "exclusiveMinimum": 0,
          "maximum": 10000000,
          "title": "Send Amount",
          "type": "number"
        }
      },
      "required": [
        "source_currency",
        "target_currency",
        "send_amount"
      ],
      "title": "compare_pricesArguments"
    }
  },
  "get_quote": {
    "title": "Get quote",
    "description": "An existing quote. GET /v3/profiles/{profileId}/quotes/{quoteId}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "quote_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Quote Id",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "quote_id"
      ],
      "title": "get_quoteArguments"
    }
  },
  "list_payment_requests": {
    "title": "List payment requests / invoices",
    "description": "Invoices and payment links. GET /v2/profiles/{profileId}/acquiring/payment-requests.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "status": {
          "anyOf": [
            {
              "pattern": "^[A-Z_]{3,30}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "e.g. DRAFT, PUBLISHED",
          "title": "Status"
        },
        "cursor": {
          "anyOf": [
            {
              "maxLength": 500,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Cursor"
        }
      },
      "required": [
        "profile_id"
      ],
      "title": "list_payment_requestsArguments"
    }
  },
  "get_payment_request": {
    "title": "Get payment request / invoice",
    "description": "One invoice / payment request. GET /v2/profiles/{profileId}/acquiring/payment-requests/{id}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "payment_request_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Payment Request Id",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "payment_request_id"
      ],
      "title": "get_payment_requestArguments"
    }
  },
  "get_invoice_currency_options": {
    "title": "Get invoice currency options",
    "description": "Balances usable to receive invoice payments, and currency eligibility.\nGET /v1/profiles/{profileId}/acquiring/requesting-configuration/currency-options.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        }
      },
      "required": [
        "profile_id"
      ],
      "title": "get_invoice_currency_optionsArguments"
    }
  },
  "list_webhook_subscriptions": {
    "title": "List webhook subscriptions",
    "description": "Profile webhook subscriptions. GET /v3/profiles/{profileId}/subscriptions.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        }
      },
      "required": [
        "profile_id"
      ],
      "title": "list_webhook_subscriptionsArguments"
    }
  },
  "get_batch_group": {
    "title": "Get batch group",
    "description": "A batch transfer group. GET /v3/profiles/{profileId}/batch-groups/{batchGroupId}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "batch_group_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Batch Group Id",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "batch_group_id"
      ],
      "title": "get_batch_groupArguments"
    }
  },
  "create_invoice_draft": {
    "title": "Create invoice draft",
    "description": "Create an invoice as a DRAFT (not sent to anyone). Business profiles only.\nLine item prices use the currency of `balance_id`. Publish separately with publish_invoice.\nPOST then PUT /v2/profiles/{profileId}/acquiring/payment-requests[/{id}].",
    "inputSchema": {
      "type": "object",
      "$defs": {
        "InvoiceLine": {
          "additionalProperties": false,
          "properties": {
            "name": {
              "maxLength": 200,
              "minLength": 1,
              "title": "Name",
              "type": "string"
            },
            "unit_price": {
              "maximum": 10000000,
              "minimum": 0,
              "title": "Unit Price",
              "type": "number"
            },
            "quantity": {
              "default": 1,
              "maximum": 100000,
              "minimum": 1,
              "title": "Quantity",
              "type": "integer"
            },
            "tax": {
              "anyOf": [
                {
                  "$ref": "#/$defs/InvoiceTax"
                },
                {
                  "type": "null"
                }
              ],
              "default": null
            }
          },
          "required": [
            "name",
            "unit_price"
          ],
          "title": "InvoiceLine",
          "type": "object"
        },
        "InvoiceTax": {
          "additionalProperties": false,
          "properties": {
            "name": {
              "default": "VAT",
              "maxLength": 50,
              "minLength": 1,
              "title": "Name",
              "type": "string"
            },
            "percentage": {
              "maximum": 100,
              "minimum": 0,
              "title": "Percentage",
              "type": "number"
            },
            "behaviour": {
              "default": "EXCLUDED",
              "enum": [
                "INCLUDED",
                "EXCLUDED"
              ],
              "title": "Behaviour",
              "type": "string"
            }
          },
          "required": [
            "percentage"
          ],
          "title": "InvoiceTax",
          "type": "object"
        },
        "Payer": {
          "additionalProperties": false,
          "properties": {
            "name": {
              "maxLength": 200,
              "minLength": 1,
              "title": "Name",
              "type": "string"
            },
            "email": {
              "anyOf": [
                {
                  "maxLength": 254,
                  "pattern": "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ],
              "default": null,
              "title": "Email"
            },
            "address": {
              "anyOf": [
                {
                  "$ref": "#/$defs/PayerAddress"
                },
                {
                  "type": "null"
                }
              ],
              "default": null
            },
            "locale": {
              "default": "en",
              "pattern": "^[a-z]{2}$",
              "title": "Locale",
              "type": "string"
            }
          },
          "required": [
            "name"
          ],
          "title": "Payer",
          "type": "object"
        },
        "PayerAddress": {
          "additionalProperties": false,
          "properties": {
            "country_iso3_code": {
              "pattern": "^[A-Za-z]{3}$",
              "title": "Country Iso3 Code",
              "type": "string"
            },
            "first_line": {
              "anyOf": [
                {
                  "maxLength": 200,
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ],
              "default": null,
              "title": "First Line"
            }
          },
          "required": [
            "country_iso3_code"
          ],
          "title": "PayerAddress",
          "type": "object"
        }
      },
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "balance_id": {
          "description": "Balance id (use list_balances).",
          "exclusiveMinimum": 0,
          "title": "Balance Id",
          "type": "integer"
        },
        "line_items": {
          "items": {
            "$ref": "#/$defs/InvoiceLine"
          },
          "maxItems": 100,
          "minItems": 1,
          "title": "Line Items",
          "type": "array"
        },
        "payer": {
          "$ref": "#/$defs/Payer"
        },
        "due_days": {
          "default": 30,
          "maximum": 365,
          "minimum": 0,
          "title": "Due Days",
          "type": "integer"
        },
        "issue_date": {
          "anyOf": [
            {
              "description": "ISO 8601 date or date-time, e.g. 2026-01-31 or 2026-01-31T00:00:00Z.",
              "pattern": "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Issue Date"
        },
        "invoice_number": {
          "anyOf": [
            {
              "maxLength": 50,
              "pattern": "^[A-Za-z0-9._/-]+$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Invoice Number"
        },
        "message": {
          "anyOf": [
            {
              "maxLength": 1000,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Free text, e.g. tax ids.",
          "title": "Message"
        },
        "payment_methods": {
          "default": [
            "BANK_TRANSFER"
          ],
          "description": "How the payer can pay. Default: BANK_TRANSFER.",
          "items": {
            "enum": [
              "BANK_TRANSFER",
              "PAY_WITH_WISE"
            ],
            "type": "string"
          },
          "maxItems": 2,
          "minItems": 1,
          "title": "Payment Methods",
          "type": "array"
        }
      },
      "required": [
        "profile_id",
        "balance_id",
        "line_items",
        "payer"
      ],
      "title": "create_invoice_draftArguments"
    }
  },
  "update_invoice_draft": {
    "title": "Update invoice draft",
    "description": "Replace the content of a DRAFT invoice.\nPUT /v2/profiles/{profileId}/acquiring/payment-requests/{id}.",
    "inputSchema": {
      "type": "object",
      "$defs": {
        "InvoiceLine": {
          "additionalProperties": false,
          "properties": {
            "name": {
              "maxLength": 200,
              "minLength": 1,
              "title": "Name",
              "type": "string"
            },
            "unit_price": {
              "maximum": 10000000,
              "minimum": 0,
              "title": "Unit Price",
              "type": "number"
            },
            "quantity": {
              "default": 1,
              "maximum": 100000,
              "minimum": 1,
              "title": "Quantity",
              "type": "integer"
            },
            "tax": {
              "anyOf": [
                {
                  "$ref": "#/$defs/InvoiceTax"
                },
                {
                  "type": "null"
                }
              ],
              "default": null
            }
          },
          "required": [
            "name",
            "unit_price"
          ],
          "title": "InvoiceLine",
          "type": "object"
        },
        "InvoiceTax": {
          "additionalProperties": false,
          "properties": {
            "name": {
              "default": "VAT",
              "maxLength": 50,
              "minLength": 1,
              "title": "Name",
              "type": "string"
            },
            "percentage": {
              "maximum": 100,
              "minimum": 0,
              "title": "Percentage",
              "type": "number"
            },
            "behaviour": {
              "default": "EXCLUDED",
              "enum": [
                "INCLUDED",
                "EXCLUDED"
              ],
              "title": "Behaviour",
              "type": "string"
            }
          },
          "required": [
            "percentage"
          ],
          "title": "InvoiceTax",
          "type": "object"
        },
        "Payer": {
          "additionalProperties": false,
          "properties": {
            "name": {
              "maxLength": 200,
              "minLength": 1,
              "title": "Name",
              "type": "string"
            },
            "email": {
              "anyOf": [
                {
                  "maxLength": 254,
                  "pattern": "^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$",
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ],
              "default": null,
              "title": "Email"
            },
            "address": {
              "anyOf": [
                {
                  "$ref": "#/$defs/PayerAddress"
                },
                {
                  "type": "null"
                }
              ],
              "default": null
            },
            "locale": {
              "default": "en",
              "pattern": "^[a-z]{2}$",
              "title": "Locale",
              "type": "string"
            }
          },
          "required": [
            "name"
          ],
          "title": "Payer",
          "type": "object"
        },
        "PayerAddress": {
          "additionalProperties": false,
          "properties": {
            "country_iso3_code": {
              "pattern": "^[A-Za-z]{3}$",
              "title": "Country Iso3 Code",
              "type": "string"
            },
            "first_line": {
              "anyOf": [
                {
                  "maxLength": 200,
                  "type": "string"
                },
                {
                  "type": "null"
                }
              ],
              "default": null,
              "title": "First Line"
            }
          },
          "required": [
            "country_iso3_code"
          ],
          "title": "PayerAddress",
          "type": "object"
        }
      },
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "payment_request_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Payment Request Id",
          "type": "string"
        },
        "balance_id": {
          "description": "Balance id (use list_balances).",
          "exclusiveMinimum": 0,
          "title": "Balance Id",
          "type": "integer"
        },
        "line_items": {
          "items": {
            "$ref": "#/$defs/InvoiceLine"
          },
          "maxItems": 100,
          "minItems": 1,
          "title": "Line Items",
          "type": "array"
        },
        "payer": {
          "$ref": "#/$defs/Payer"
        },
        "due_date": {
          "description": "ISO 8601 date or date-time, e.g. 2026-01-31 or 2026-01-31T00:00:00Z.",
          "pattern": "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
          "title": "Due Date",
          "type": "string"
        },
        "issue_date": {
          "anyOf": [
            {
              "description": "ISO 8601 date or date-time, e.g. 2026-01-31 or 2026-01-31T00:00:00Z.",
              "pattern": "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d{1,6})?)?(Z|[+-]\\d{2}:?\\d{2})?)?$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Issue Date"
        },
        "invoice_number": {
          "anyOf": [
            {
              "maxLength": 50,
              "pattern": "^[A-Za-z0-9._/-]+$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Invoice Number"
        },
        "message": {
          "anyOf": [
            {
              "maxLength": 1000,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Free text, e.g. tax ids.",
          "title": "Message"
        },
        "payment_methods": {
          "default": [
            "BANK_TRANSFER"
          ],
          "description": "How the payer can pay. Default: BANK_TRANSFER.",
          "items": {
            "enum": [
              "BANK_TRANSFER",
              "PAY_WITH_WISE"
            ],
            "type": "string"
          },
          "maxItems": 2,
          "minItems": 1,
          "title": "Payment Methods",
          "type": "array"
        }
      },
      "required": [
        "profile_id",
        "payment_request_id",
        "balance_id",
        "line_items",
        "payer",
        "due_date"
      ],
      "title": "update_invoice_draftArguments"
    }
  },
  "publish_invoice": {
    "title": "Publish invoice",
    "description": "Publish a DRAFT invoice: it gets a payment link and becomes payable. Requires confirm=true.\nPUT /v2/profiles/{profileId}/acquiring/payment-requests/{id}/status.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "payment_request_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Payment Request Id",
          "type": "string"
        },
        "confirm": {
          "default": false,
          "description": "Must be true: publishing makes the invoice payable.",
          "title": "Confirm",
          "type": "boolean"
        }
      },
      "required": [
        "profile_id",
        "payment_request_id"
      ],
      "title": "publish_invoiceArguments"
    }
  },
  "cancel_invoice": {
    "title": "Cancel invoice",
    "description": "Cancel (invalidate) a published invoice so it can no longer be paid. Requires confirm=true.\nPUT /v2/profiles/{profileId}/acquiring/payment-requests/{id}/status with status INVALIDATED.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "payment_request_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Payment Request Id",
          "type": "string"
        },
        "confirm": {
          "default": false,
          "description": "Must be true: the payment link stops working.",
          "title": "Confirm",
          "type": "boolean"
        }
      },
      "required": [
        "profile_id",
        "payment_request_id"
      ],
      "title": "cancel_invoiceArguments"
    }
  },
  "create_webhook_subscription": {
    "title": "Create webhook subscription",
    "description": "Subscribe an HTTPS URL to profile events. POST /v3/profiles/{profileId}/subscriptions.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "name": {
          "maxLength": 100,
          "minLength": 1,
          "title": "Name",
          "type": "string"
        },
        "trigger_on": {
          "description": "Event type, e.g. transfers#state-change",
          "pattern": "^[a-z0-9#._-]{3,80}$",
          "title": "Trigger On",
          "type": "string"
        },
        "url": {
          "description": "HTTPS endpoint only.",
          "pattern": "^https://[^\\s]{4,500}$",
          "title": "Url",
          "type": "string"
        },
        "version": {
          "default": "2.0.0",
          "pattern": "^\\d+\\.\\d+\\.\\d+$",
          "title": "Version",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "name",
        "trigger_on",
        "url"
      ],
      "title": "create_webhook_subscriptionArguments"
    }
  },
  "delete_webhook_subscription": {
    "title": "Delete webhook subscription",
    "description": "Delete a webhook subscription. Requires confirm=true.\nDELETE /v3/profiles/{profileId}/subscriptions/{subscriptionId}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "subscription_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Subscription Id",
          "type": "string"
        },
        "confirm": {
          "default": false,
          "title": "Confirm",
          "type": "boolean"
        }
      },
      "required": [
        "profile_id",
        "subscription_id"
      ],
      "title": "delete_webhook_subscriptionArguments"
    }
  },
  "create_recipient": {
    "title": "Create recipient",
    "description": "Create a recipient (payee) account. Creating a recipient does not move money.\nPOST /v1/accounts.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Currency",
          "type": "string"
        },
        "type": {
          "description": "e.g. iban, sort_code, aba",
          "pattern": "^[a-z_]{2,40}$",
          "title": "Type",
          "type": "string"
        },
        "account_holder_name": {
          "maxLength": 140,
          "minLength": 2,
          "title": "Account Holder Name",
          "type": "string"
        },
        "details": {
          "additionalProperties": true,
          "description": "Fields from get_account_requirements, e.g. {'iban': ...}",
          "title": "Details",
          "type": "object"
        },
        "owned_by_customer": {
          "default": false,
          "title": "Owned By Customer",
          "type": "boolean"
        }
      },
      "required": [
        "profile_id",
        "currency",
        "type",
        "account_holder_name",
        "details"
      ],
      "title": "create_recipientArguments"
    }
  },
  "delete_recipient": {
    "title": "Deactivate recipient",
    "description": "Deactivate (delete) a recipient account. Requires confirm=true. DELETE /v2/accounts/{id}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "recipient_id": {
          "description": "Recipient account id (use list_recipients).",
          "exclusiveMinimum": 0,
          "title": "Recipient Id",
          "type": "integer"
        },
        "confirm": {
          "default": false,
          "title": "Confirm",
          "type": "boolean"
        }
      },
      "required": [
        "recipient_id"
      ],
      "title": "delete_recipientArguments"
    }
  },
  "create_quote": {
    "title": "Create quote",
    "description": "Create a quote (price + rate lock). A quote alone moves no money; it is needed for\ntransfers and balance conversions. Give exactly one of source_amount / target_amount.\nPOST /v3/profiles/{profileId}/quotes.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "source_currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Source Currency",
          "type": "string"
        },
        "target_currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Target Currency",
          "type": "string"
        },
        "source_amount": {
          "anyOf": [
            {
              "exclusiveMinimum": 0,
              "maximum": 10000000,
              "type": "number"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Source Amount"
        },
        "target_amount": {
          "anyOf": [
            {
              "exclusiveMinimum": 0,
              "maximum": 10000000,
              "type": "number"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Target Amount"
        },
        "target_account": {
          "anyOf": [
            {
              "description": "Recipient account id (use list_recipients).",
              "exclusiveMinimum": 0,
              "type": "integer"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Target Account"
        },
        "pay_out": {
          "anyOf": [
            {
              "enum": [
                "BANK_TRANSFER",
                "BALANCE",
                "SWIFT",
                "SWIFT_OUR",
                "INTERAC"
              ],
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Pay Out"
        }
      },
      "required": [
        "profile_id",
        "source_currency",
        "target_currency"
      ],
      "title": "create_quoteArguments"
    }
  },
  "update_quote": {
    "title": "Update quote",
    "description": "Attach a recipient to a quote (refreshes fees). PATCH /v3/profiles/{profileId}/quotes/{quoteId}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "quote_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Quote Id",
          "type": "string"
        },
        "target_account": {
          "description": "Recipient account id (use list_recipients).",
          "exclusiveMinimum": 0,
          "title": "Target Account",
          "type": "integer"
        },
        "pay_out": {
          "anyOf": [
            {
              "enum": [
                "BANK_TRANSFER",
                "BALANCE",
                "SWIFT",
                "SWIFT_OUR",
                "INTERAC"
              ],
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Pay Out"
        }
      },
      "required": [
        "profile_id",
        "quote_id",
        "target_account"
      ],
      "title": "update_quoteArguments"
    }
  },
  "validate_transfer_requirements": {
    "title": "Validate transfer requirements",
    "description": "Check which extra fields a transfer needs. Creates nothing. POST /v1/transfer-requirements.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "target_account": {
          "description": "Recipient account id (use list_recipients).",
          "exclusiveMinimum": 0,
          "title": "Target Account",
          "type": "integer"
        },
        "quote_uuid": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Quote Uuid",
          "type": "string"
        },
        "details": {
          "anyOf": [
            {
              "additionalProperties": true,
              "type": "object"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Details"
        }
      },
      "required": [
        "target_account",
        "quote_uuid"
      ],
      "title": "validate_transfer_requirementsArguments"
    }
  },
  "create_transfer": {
    "title": "Create transfer draft (unfunded)",
    "description": "Create an UNFUNDED transfer (draft) from a quote of `profile_id`. No money moves: the\ndraft appears in the Wise app, where the account owner reviews and pays it (or it can be\nfunded with prepare/execute_fund_transfer if the transfer_funding scope is enabled).\nThe quote is fetched first: it must belong to `profile_id` (and WISE_ALLOWED_PROFILE_IDS),\nand its source amount must respect WISE_MAX_AMOUNT_PER_TX. POST /v1/transfers.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "target_account": {
          "description": "Recipient account id (use list_recipients).",
          "exclusiveMinimum": 0,
          "title": "Target Account",
          "type": "integer"
        },
        "quote_uuid": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Quote Uuid",
          "type": "string"
        },
        "reference": {
          "anyOf": [
            {
              "maxLength": 100,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Payment reference shown to the recipient.",
          "title": "Reference"
        },
        "customer_transaction_id": {
          "anyOf": [
            {
              "pattern": "^[0-9a-fA-F-]{36}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Idempotency UUID; generated if omitted.",
          "title": "Customer Transaction Id"
        },
        "transfer_purpose": {
          "anyOf": [
            {
              "maxLength": 100,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Transfer Purpose"
        },
        "transfer_purpose_sub": {
          "anyOf": [
            {
              "maxLength": 100,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "details.transferPurposeSubTransferPurpose",
          "title": "Transfer Purpose Sub"
        },
        "invoice_number": {
          "anyOf": [
            {
              "maxLength": 100,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "details.transferPurposeInvoiceNumber",
          "title": "Invoice Number"
        },
        "source_of_funds": {
          "anyOf": [
            {
              "maxLength": 100,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "title": "Source Of Funds"
        }
      },
      "required": [
        "profile_id",
        "target_account",
        "quote_uuid"
      ],
      "title": "create_transferArguments"
    }
  },
  "cancel_transfer": {
    "title": "Cancel transfer",
    "description": "Cancel a transfer that has not been sent yet. Requires confirm=true.\nPUT /v1/transfers/{transferId}/cancel.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "transfer_id": {
          "description": "Transfer id (use list_transfers).",
          "exclusiveMinimum": 0,
          "title": "Transfer Id",
          "type": "integer"
        },
        "confirm": {
          "default": false,
          "title": "Confirm",
          "type": "boolean"
        }
      },
      "required": [
        "transfer_id"
      ],
      "title": "cancel_transferArguments"
    }
  },
  "prepare_fund_transfer": {
    "title": "Prepare transfer funding (step 1/2)",
    "description": "Step 1 of 2 before paying a transfer from your balance. Moves nothing: returns the\namount, recipient and a single-use confirmation token for execute_fund_transfer.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "transfer_id": {
          "description": "Transfer id (use list_transfers).",
          "exclusiveMinimum": 0,
          "title": "Transfer Id",
          "type": "integer"
        }
      },
      "required": [
        "profile_id",
        "transfer_id"
      ],
      "title": "prepare_fund_transferArguments"
    }
  },
  "execute_fund_transfer": {
    "title": "Fund transfer (step 2/2, moves money)",
    "description": "Step 2 of 2: pay the transfer from your Wise balance. MOVES MONEY. Requires the token from\nprepare_fund_transfer. POST /v3/profiles/{profileId}/transfers/{transferId}/payments.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "transfer_id": {
          "description": "Transfer id (use list_transfers).",
          "exclusiveMinimum": 0,
          "title": "Transfer Id",
          "type": "integer"
        },
        "confirmation_token": {
          "description": "Token returned by the matching prepare_* tool.",
          "maxLength": 400,
          "minLength": 10,
          "title": "Confirmation Token",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "transfer_id",
        "confirmation_token"
      ],
      "title": "execute_fund_transferArguments"
    }
  },
  "create_batch_group": {
    "title": "Create batch group",
    "description": "Create an empty batch transfer group. POST /v3/profiles/{profileId}/batch-groups.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "source_currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Source Currency",
          "type": "string"
        },
        "name": {
          "maxLength": 100,
          "minLength": 1,
          "title": "Name",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "source_currency",
        "name"
      ],
      "title": "create_batch_groupArguments"
    }
  },
  "add_batch_transfer": {
    "title": "Add transfer to batch group",
    "description": "Add an (unfunded) transfer to a batch group.\nPOST /v3/profiles/{profileId}/batch-groups/{batchGroupId}/transfers.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "batch_group_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Batch Group Id",
          "type": "string"
        },
        "target_account": {
          "description": "Recipient account id (use list_recipients).",
          "exclusiveMinimum": 0,
          "title": "Target Account",
          "type": "integer"
        },
        "quote_uuid": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Quote Uuid",
          "type": "string"
        },
        "reference": {
          "anyOf": [
            {
              "maxLength": 100,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Payment reference shown to the recipient.",
          "title": "Reference"
        },
        "customer_transaction_id": {
          "anyOf": [
            {
              "pattern": "^[0-9a-fA-F-]{36}$",
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Idempotency UUID; generated if omitted.",
          "title": "Customer Transaction Id"
        }
      },
      "required": [
        "profile_id",
        "batch_group_id",
        "target_account",
        "quote_uuid"
      ],
      "title": "add_batch_transferArguments"
    }
  },
  "update_batch_group_status": {
    "title": "Complete or cancel batch group",
    "description": "Close a batch group for funding (COMPLETED) or cancel it (CANCELLED). Requires confirm=true.\nPATCH /v3/profiles/{profileId}/batch-groups/{batchGroupId}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "batch_group_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Batch Group Id",
          "type": "string"
        },
        "status": {
          "enum": [
            "COMPLETED",
            "CANCELLED"
          ],
          "title": "Status",
          "type": "string"
        },
        "version": {
          "description": "Current `version` from get_batch_group.",
          "minimum": 0,
          "title": "Version",
          "type": "integer"
        },
        "confirm": {
          "default": false,
          "title": "Confirm",
          "type": "boolean"
        }
      },
      "required": [
        "profile_id",
        "batch_group_id",
        "status",
        "version"
      ],
      "title": "update_batch_group_statusArguments"
    }
  },
  "prepare_fund_batch_group": {
    "title": "Prepare batch funding (step 1/2)",
    "description": "Step 1 of 2 before paying a whole batch from your balance. Moves nothing.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "batch_group_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Batch Group Id",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "batch_group_id"
      ],
      "title": "prepare_fund_batch_groupArguments"
    }
  },
  "execute_fund_batch_group": {
    "title": "Fund batch group (step 2/2, moves money)",
    "description": "Step 2 of 2: pay every transfer of a COMPLETED batch group from balance. MOVES MONEY.\nPOST /v3/profiles/{profileId}/batch-payments/{batchGroupId}/payments.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "batch_group_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Batch Group Id",
          "type": "string"
        },
        "confirmation_token": {
          "description": "Token returned by the matching prepare_* tool.",
          "maxLength": 400,
          "minLength": 10,
          "title": "Confirmation Token",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "batch_group_id",
        "confirmation_token"
      ],
      "title": "execute_fund_batch_groupArguments"
    }
  },
  "open_balance": {
    "title": "Open balance or jar",
    "description": "Open a currency balance (STANDARD) or a jar (SAVINGS). Moves no money.\nPOST /v4/profiles/{profileId}/balances.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Currency",
          "type": "string"
        },
        "type": {
          "default": "STANDARD",
          "enum": [
            "STANDARD",
            "SAVINGS"
          ],
          "title": "Type",
          "type": "string"
        },
        "name": {
          "anyOf": [
            {
              "maxLength": 60,
              "type": "string"
            },
            {
              "type": "null"
            }
          ],
          "default": null,
          "description": "Required for SAVINGS (jars).",
          "title": "Name"
        }
      },
      "required": [
        "profile_id",
        "currency"
      ],
      "title": "open_balanceArguments"
    }
  },
  "close_balance": {
    "title": "Close balance or jar",
    "description": "Close an empty balance or jar. Requires confirm=true.\nDELETE /v4/profiles/{profileId}/balances/{balanceId}.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "balance_id": {
          "description": "Balance id (use list_balances).",
          "exclusiveMinimum": 0,
          "title": "Balance Id",
          "type": "integer"
        },
        "confirm": {
          "default": false,
          "title": "Confirm",
          "type": "boolean"
        }
      },
      "required": [
        "profile_id",
        "balance_id"
      ],
      "title": "close_balanceArguments"
    }
  },
  "prepare_balance_conversion": {
    "title": "Prepare currency conversion (step 1/2)",
    "description": "Step 1 of 2 to convert between two of your balances using a quote created with\ncreate_quote (payOut=BALANCE). Moves nothing; returns a single-use confirmation token.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "quote_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Quote Id",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "quote_id"
      ],
      "title": "prepare_balance_conversionArguments"
    }
  },
  "execute_balance_conversion": {
    "title": "Convert currency (step 2/2, moves money)",
    "description": "Step 2 of 2: execute the conversion. MOVES MONEY between your balances.\nPOST /v2/profiles/{profileId}/balance-movements.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "quote_id": {
          "description": "Wise resource id (UUID).",
          "pattern": "^[A-Za-z0-9-]{1,64}$",
          "title": "Quote Id",
          "type": "string"
        },
        "confirmation_token": {
          "description": "Token returned by the matching prepare_* tool.",
          "maxLength": 400,
          "minLength": 10,
          "title": "Confirmation Token",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "quote_id",
        "confirmation_token"
      ],
      "title": "execute_balance_conversionArguments"
    }
  },
  "prepare_balance_move": {
    "title": "Prepare move between balances/jars (step 1/2)",
    "description": "Step 1 of 2 to move money between two of your same-currency balances (e.g. into a jar).\nMoves nothing; returns a single-use confirmation token.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "source_balance_id": {
          "description": "Balance id (use list_balances).",
          "exclusiveMinimum": 0,
          "title": "Source Balance Id",
          "type": "integer"
        },
        "target_balance_id": {
          "description": "Balance id (use list_balances).",
          "exclusiveMinimum": 0,
          "title": "Target Balance Id",
          "type": "integer"
        },
        "amount": {
          "description": "Amount (> 0).",
          "exclusiveMinimum": 0,
          "maximum": 10000000,
          "title": "Amount",
          "type": "number"
        },
        "currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Currency",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "source_balance_id",
        "target_balance_id",
        "amount",
        "currency"
      ],
      "title": "prepare_balance_moveArguments"
    }
  },
  "execute_balance_move": {
    "title": "Move between balances/jars (step 2/2, moves money)",
    "description": "Step 2 of 2: move the money. POST /v2/profiles/{profileId}/balance-movements.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "profile_id": {
          "description": "Wise profile id (use list_profiles).",
          "exclusiveMinimum": 0,
          "title": "Profile Id",
          "type": "integer"
        },
        "source_balance_id": {
          "description": "Balance id (use list_balances).",
          "exclusiveMinimum": 0,
          "title": "Source Balance Id",
          "type": "integer"
        },
        "target_balance_id": {
          "description": "Balance id (use list_balances).",
          "exclusiveMinimum": 0,
          "title": "Target Balance Id",
          "type": "integer"
        },
        "amount": {
          "description": "Amount (> 0).",
          "exclusiveMinimum": 0,
          "maximum": 10000000,
          "title": "Amount",
          "type": "number"
        },
        "currency": {
          "description": "ISO 4217 currency code, e.g. EUR.",
          "pattern": "^[A-Z]{3}$",
          "title": "Currency",
          "type": "string"
        },
        "confirmation_token": {
          "description": "Token returned by the matching prepare_* tool.",
          "maxLength": 400,
          "minLength": 10,
          "title": "Confirmation Token",
          "type": "string"
        }
      },
      "required": [
        "profile_id",
        "source_balance_id",
        "target_balance_id",
        "amount",
        "currency",
        "confirmation_token"
      ],
      "title": "execute_balance_moveArguments"
    }
  },
};
