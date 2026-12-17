"""Excel format declarations without importing parser dependencies."""

WORKBOOK_FORMATS = frozenset({"xls", "xlsx", "xlsm"})
WORKBOOK_MIMES = {
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "xlsm": "application/vnd.ms-excel.sheet.macroEnabled.12",
    "xls": "application/vnd.ms-excel",
}
