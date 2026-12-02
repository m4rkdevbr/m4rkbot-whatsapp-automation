-- M4rkBot schema (SQL Server 2019+). Fictional demo store; no real data.
IF DB_ID('m4rkbot') IS NULL CREATE DATABASE m4rkbot;
GO
USE m4rkbot;
GO

IF OBJECT_ID('dbo.products') IS NULL
CREATE TABLE dbo.products (
    id           INT IDENTITY PRIMARY KEY,
    sku          VARCHAR(20)   NOT NULL UNIQUE,
    name         NVARCHAR(80)  NOT NULL,
    price_cents  INT           NOT NULL CHECK (price_cents > 0),
    active       BIT           NOT NULL DEFAULT 1
);

IF OBJECT_ID('dbo.customers') IS NULL
CREATE TABLE dbo.customers (
    wa_id       VARCHAR(20)   NOT NULL PRIMARY KEY,   -- WhatsApp id (phone in E.164 without +)
    name        NVARCHAR(120) NULL,
    created_at  DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME(),
    updated_at  DATETIME2(0)  NOT NULL DEFAULT SYSUTCDATETIME()
);

IF OBJECT_ID('dbo.orders') IS NULL
CREATE TABLE dbo.orders (
    id           INT IDENTITY PRIMARY KEY,
    wa_id        VARCHAR(20)  NOT NULL REFERENCES dbo.customers (wa_id),
    status       VARCHAR(12)  NOT NULL DEFAULT 'recebido'
                 CHECK (status IN ('recebido', 'em_preparo', 'pronto', 'cancelado')),
    total_cents  INT          NOT NULL,
    created_at   DATETIME2(0) NOT NULL DEFAULT SYSUTCDATETIME(),
    updated_at   DATETIME2(0) NOT NULL DEFAULT SYSUTCDATETIME()
);

IF OBJECT_ID('dbo.order_items') IS NULL
CREATE TABLE dbo.order_items (
    order_id          INT NOT NULL REFERENCES dbo.orders (id),
    product_id        INT NOT NULL REFERENCES dbo.products (id),
    quantity          INT NOT NULL CHECK (quantity BETWEEN 1 AND 50),
    unit_price_cents  INT NOT NULL,
    PRIMARY KEY (order_id, product_id)
);

-- Every inbound WhatsApp message, keyed by its id: the database-level idempotency guard.
IF OBJECT_ID('dbo.inbound_messages') IS NULL
CREATE TABLE dbo.inbound_messages (
    message_id   VARCHAR(128)   NOT NULL PRIMARY KEY,
    wa_id        VARCHAR(20)    NOT NULL,
    body         NVARCHAR(1000) NULL,
    intent       VARCHAR(20)    NULL,
    reply        NVARCHAR(2000) NULL,
    received_at  DATETIME2(0)   NOT NULL DEFAULT SYSUTCDATETIME()
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_orders_wa_id')
CREATE INDEX ix_orders_wa_id ON dbo.orders (wa_id, id DESC);
GO

-- Registers a message once. Returns is_new = 0 when WhatsApp re-delivers the same id.
CREATE OR ALTER PROCEDURE dbo.usp_register_inbound
    @message_id VARCHAR(128), @wa_id VARCHAR(20), @name NVARCHAR(120), @body NVARCHAR(1000),
    @intent VARCHAR(20)
AS
BEGIN
    SET NOCOUNT ON;
    BEGIN TRY
        BEGIN TRAN;
        INSERT dbo.inbound_messages (message_id, wa_id, body, intent)
        VALUES (@message_id, @wa_id, @body, @intent);

        MERGE dbo.customers AS c
        USING (SELECT @wa_id AS wa_id, @name AS name) AS s ON c.wa_id = s.wa_id
        WHEN MATCHED THEN UPDATE SET name = COALESCE(s.name, c.name), updated_at = SYSUTCDATETIME()
        WHEN NOT MATCHED THEN INSERT (wa_id, name) VALUES (s.wa_id, s.name);
        COMMIT;
        SELECT CAST(1 AS BIT) AS is_new;
    END TRY
    BEGIN CATCH
        IF @@TRANCOUNT > 0 ROLLBACK;
        IF ERROR_NUMBER() IN (2627, 2601)   -- duplicate key: already processed
            SELECT CAST(0 AS BIT) AS is_new;
        ELSE
            THROW;
    END CATCH
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_menu
AS
BEGIN
    SET NOCOUNT ON;
    SELECT sku, name, price_cents FROM dbo.products WHERE active = 1 ORDER BY id;
END
GO

-- Creates an order for the best product match. ok = 0 with a reason when it can't.
CREATE OR ALTER PROCEDURE dbo.usp_create_order
    @wa_id VARCHAR(20), @product_query NVARCHAR(80), @quantity INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @product_id INT, @product_name NVARCHAR(80), @price INT, @order_id INT;

    IF @quantity IS NULL OR @quantity NOT BETWEEN 1 AND 50
    BEGIN
        SELECT CAST(0 AS BIT) AS ok, 'invalid_quantity' AS reason;
        RETURN;
    END

    SELECT TOP 1 @product_id = id, @product_name = name, @price = price_cents
    FROM dbo.products
    WHERE active = 1
      AND (sku = @product_query
           OR name COLLATE Latin1_General_CI_AI LIKE '%' + @product_query + '%')
    ORDER BY CASE WHEN sku = @product_query THEN 0 ELSE 1 END, LEN(name);

    IF @product_id IS NULL
    BEGIN
        SELECT CAST(0 AS BIT) AS ok, 'product_not_found' AS reason;
        RETURN;
    END

    BEGIN TRAN;
    INSERT dbo.orders (wa_id, total_cents) VALUES (@wa_id, @price * @quantity);
    SET @order_id = SCOPE_IDENTITY();
    INSERT dbo.order_items (order_id, product_id, quantity, unit_price_cents)
    VALUES (@order_id, @product_id, @quantity, @price);
    COMMIT;

    SELECT CAST(1 AS BIT) AS ok, @order_id AS order_id, @product_name AS product,
           @quantity AS quantity, @price * @quantity AS total_cents, 'recebido' AS status;
END
GO

-- Status of one order, or of the customer's latest order when @order_id is NULL.
-- Only returns orders that belong to the sender.
CREATE OR ALTER PROCEDURE dbo.usp_order_status
    @wa_id VARCHAR(20), @order_id INT = NULL
AS
BEGIN
    SET NOCOUNT ON;
    SELECT TOP 1 o.id AS order_id, o.status, o.total_cents,
           CONVERT(VARCHAR(16), o.created_at, 120) AS created_at
    FROM dbo.orders o
    WHERE o.wa_id = @wa_id AND (@order_id IS NULL OR o.id = @order_id)
    ORDER BY o.id DESC;
END
GO

-- Cancels an order of the sender while it is still 'recebido'.
CREATE OR ALTER PROCEDURE dbo.usp_cancel_order
    @wa_id VARCHAR(20), @order_id INT
AS
BEGIN
    SET NOCOUNT ON;
    DECLARE @status VARCHAR(12);
    SELECT @status = status FROM dbo.orders WHERE id = @order_id AND wa_id = @wa_id;

    IF @status IS NULL
        SELECT CAST(0 AS BIT) AS ok, @order_id AS order_id, 'not_found' AS reason;
    ELSE IF @status <> 'recebido'
        SELECT CAST(0 AS BIT) AS ok, @order_id AS order_id, 'status_' + @status AS reason;
    ELSE
    BEGIN
        UPDATE dbo.orders SET status = 'cancelado', updated_at = SYSUTCDATETIME()
        WHERE id = @order_id;
        SELECT CAST(1 AS BIT) AS ok, @order_id AS order_id, 'cancelado' AS reason;
    END
END
GO

CREATE OR ALTER PROCEDURE dbo.usp_save_reply
    @message_id VARCHAR(128), @reply NVARCHAR(2000)
AS
BEGIN
    SET NOCOUNT ON;
    UPDATE dbo.inbound_messages SET reply = @reply WHERE message_id = @message_id;
END
GO
