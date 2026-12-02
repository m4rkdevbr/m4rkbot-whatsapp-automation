-- Fictional catalog for the demo store.
USE m4rkbot;
GO
MERGE dbo.products AS p
USING (VALUES
    ('PQ01', N'Pão de queijo (6 un.)', 1200),
    ('CF01', N'Café coado 300 ml', 800),
    ('BL01', N'Bolo de cenoura (fatia)', 950),
    ('SC01', N'Suco de laranja 400 ml', 1100),
    ('CX01', N'Coxinha de frango', 750)
) AS s (sku, name, price_cents) ON p.sku = s.sku
WHEN NOT MATCHED THEN INSERT (sku, name, price_cents) VALUES (s.sku, s.name, s.price_cents);
GO
