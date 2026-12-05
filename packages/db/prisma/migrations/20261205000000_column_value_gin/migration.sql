CREATE INDEX "ColumnValue_value_idx" ON "ColumnValue" USING GIN ("value" jsonb_path_ops);
