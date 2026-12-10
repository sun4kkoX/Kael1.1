# KAEL — Business Intelligence API

## Guarantees

- All endpoints require a verified Supabase Bearer session.
- Calculations run in the KAEL backend using the Python standard library and dependencies already installed in the project. No paid AI provider is called.
- Spreadsheet import supports CSV, legacy XLS, XLSX and XLSM files up to 10 MB.
- Legacy XLS is parsed with pandas' Calamine engine; embedded macros are never executed.
- XLSM VBA payloads are treated as inert archive data. KAEL reads workbook cells in read-only/data-only mode and never executes VBA. External workbook links, ActiveX, embedded OLE objects and Excel 4 macro sheets remain blocked.
- Inputs are processed in memory. These endpoints do not write source rows or financial assumptions to the database.
- Missing values are not silently changed to zero. For financial models, provide zero only when the value is known to be zero.
- Requests have bounded body sizes and reject unknown request properties.
- DAX and Excel endpoints generate formula text. They do not execute formulas inside Power BI or Excel.

## Endpoints

All examples below are JSON bodies sent with POST and an authenticated Bearer token.

| Endpoint | Purpose |
|---|---|
| /api/intelligence/time | Monthly aggregation, MoM, YoY and YTD |
| /api/intelligence/pareto | Category contribution and cumulative Pareto |
| /api/intelligence/ranking | Grouped ranking with dense ties |
| /api/intelligence/financial/model | Managerial DRE, cash flow and user-defined scenarios |
| /api/intelligence/powerbi/dax | DAX measure text generation |
| /api/intelligence/excel/formula | PROCX, LET, LAMBDA and dynamic-array formulas |

## Time intelligence

Example:

~~~json
{
  "columns": ["Data", "Receita"],
  "rows": [
    ["2025-01-05", "100.00"],
    ["2026-01-05", "125.00"]
  ],
  "date_column": "Data",
  "value_column": "Receita"
}
~~~

- Dates must use ISO format (YYYY-MM-DD or ISO datetime).
- Results are grouped by calendar month.
- MoM and YoY are returned only when the comparison month exists in the input.
- YTD is the sum of months present up to the current month. ytd_missing_months and ytd_is_partial make gaps explicit.
- Missing months are never added as zero.

## Pareto and ranking

Both endpoints require existing category and numeric columns. Values are grouped by category, and mixed measurement units are rejected.

Pareto requires non-negative values and a positive total. categories_to_reach_80_percent includes the category that crosses the 80% threshold. Ranking uses dense ranks for ties; name order is only the deterministic display order.

## Financial model

Example period shape (send monetary inputs as decimal strings to avoid binary floating-point conversion):

~~~json
{
  "currency": "BRL",
  "starting_cash": "50000.00",
  "periods": [{
    "period": "2026-01",
    "gross_revenue": "100000.00",
    "sales_deductions": "8000.00",
    "variable_costs": "35000.00",
    "fixed_costs": "22000.00",
    "depreciation": "3000.00",
    "financial_expenses": "1200.00",
    "income_taxes": "5000.00",
    "change_in_receivables": "4000.00",
    "change_in_payables": "1500.00",
    "capex": "2500.00",
    "financing_inflows": "0.00",
    "debt_amortization": "1000.00",
    "dividends": "0.00"
  }],
  "scenarios": [{
    "name": "Crescimento",
    "revenue_change_percent": "10",
    "variable_cost_change_percent": "8",
    "fixed_cost_change_percent": "2"
  }]
}
~~~

Every field is required for each month. Values are not inferred from revenue or another field. Periods must be consecutive months; the API rejects gaps rather than carrying cash across an unexplained period.

The current managerial presentation uses these definitions:

- Net revenue = gross revenue − sales deductions.
- Gross profit = net revenue − variable costs.
- EBITDA = gross profit − fixed costs.
- EBIT = EBITDA − depreciation.
- Net income = EBIT − financial expenses − income taxes supplied by the user.
- Operating cash flow = net income + depreciation − increase in receivables + increase in payables.
- Investing cash flow = −CAPEX.
- Financing cash flow = financing inflows − debt amortization − dividends.

Scenarios change only gross revenue, variable costs and fixed costs by the supplied percentages. Other values remain at their base input. This is a managerial model, not a substitute for statutory financial statements, tax calculations, accounting policy or professional review.

## Excel formula generator

formula_type supports:

- procx: requires lookup_value, lookup_array, return_array.
- let_variation: requires current_value, previous_value.
- lambda_variation: requires current_value, previous_value.
- unique: requires array_reference.
- sort: requires array_reference, with optional sort_index and sort_order (1 ascending, -1 descending).
- filter: requires array_reference, include_reference and criteria_value; operator is allowlisted.
- sequence: supports bounded rows, columns, start and step.

References must be simple A1 ranges/cells or structured table-column references. Arbitrary formula fragments are not accepted as references or filter operators. Dynamic-array results need enough empty cells to spill.

Compatibility varies by function and Excel edition. PROCX is not natively available in Excel 2016/2019; modern dynamic-array functions require a compatible edition such as Microsoft 365, Excel 2021 or Excel 2024. LAMBDA has its own edition requirements; verify the target user's Excel release before rollout.

## Power BI DAX generator

The generator returns base aggregation measures, prior-year and prior-month comparisons, YoY/MoM percentages, YTD, ranking and Pareto measures when corresponding calendar/category fields are supplied.

Before using time-intelligence measures, create a continuous calendar table, mark it as a date table, and establish an active relationship to the fact table. Review each generated measure against the actual model, filter direction, fiscal calendar and granularity. The API does not connect to a Power BI tenant or validate DAX execution.
