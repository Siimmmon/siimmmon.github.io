using Microsoft.Data.Sqlite;

sealed record Account(long Id, string Name, string Role, string PasswordHash, string Stamp);
sealed record Change(long Id, long ItemId, string Item, string Unit, long Delta, long Balance,
    string By, string At, string Note);
sealed record Item(long Id, string Name, long TypeId, string Type, Dictionary<string, long> Balances);
sealed class StockConflict(string message) : Exception(message);

sealed class StockStore(string file)
{
    public static readonly string[] Units = ["pieces", "box", "carton"];
    SqliteConnection Open()
    {
        var db = new SqliteConnection(new SqliteConnectionStringBuilder
        {
            DataSource = file, ForeignKeys = true, DefaultTimeout = 10
        }.ToString());
        db.Open();
        return db;
    }

    static SqliteCommand Command(SqliteConnection db, string sql, params (string, object)[] values)
    {
        var cmd = db.CreateCommand();
        cmd.CommandText = sql;
        foreach (var (key, value) in values) cmd.Parameters.AddWithValue("$" + key, value);
        return cmd;
    }

    public void Initialize()
    {
        using var db = Open();
        using var cmd = Command(db, """
          PRAGMA journal_mode=WAL;
          CREATE TABLE IF NOT EXISTS accounts(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
            role TEXT NOT NULL CHECK(role IN ('Admin','Staff')), hash TEXT NOT NULL, stamp TEXT NOT NULL);
          CREATE TABLE IF NOT EXISTS types(id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE);
          CREATE TABLE IF NOT EXISTS items(id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE,
            type INTEGER NOT NULL REFERENCES types(id), UNIQUE(type,name));
          CREATE TABLE IF NOT EXISTS balances(item INTEGER NOT NULL REFERENCES items(id), unit TEXT NOT NULL,
            balance INTEGER NOT NULL CHECK(balance BETWEEN 0 AND 1000000000), PRIMARY KEY(item,unit));
          CREATE TABLE IF NOT EXISTS journal(id INTEGER PRIMARY KEY, item INTEGER NOT NULL REFERENCES items(id),
            unit TEXT NOT NULL, delta INTEGER NOT NULL, balance INTEGER NOT NULL,
            actor TEXT NOT NULL, at TEXT NOT NULL, note TEXT NOT NULL);
          """);
        cmd.ExecuteNonQuery();
    }

    public bool HasAdmin()
    {
        using var db = Open();
        using var cmd = Command(db, "SELECT EXISTS(SELECT 1 FROM accounts WHERE role='Admin')");
        return (long)cmd.ExecuteScalar()! != 0;
    }

    public bool Setup(string name, string hash)
    {
        using var db = Open();
        using var cmd = Command(db, """
          INSERT INTO accounts(name,role,hash,stamp) SELECT $name,'Admin',$hash,$stamp
            WHERE NOT EXISTS(SELECT 1 FROM accounts WHERE role='Admin')
          """, ("name", name), ("hash", hash), ("stamp", Guid.NewGuid().ToString()));
        return cmd.ExecuteNonQuery() == 1;
    }

    public Account? FindAccount(string name)
    {
        using var db = Open();
        using var cmd = Command(db, "SELECT id,name,role,hash,stamp FROM accounts WHERE name=$name", ("name", name));
        using var reader = cmd.ExecuteReader();
        return reader.Read() ? new(reader.GetInt64(0), reader.GetString(1), reader.GetString(2),
            reader.GetString(3), reader.GetString(4)) : null;
    }

    public object Accounts()
    {
        using var db = Open();
        using var cmd = Command(db, "SELECT id,name,role FROM accounts ORDER BY id");
        using var reader = cmd.ExecuteReader();
        var result = new List<object>();
        while (reader.Read()) result.Add(new { id = reader.GetInt64(0), name = reader.GetString(1), role = reader.GetString(2) });
        return result;
    }

    public long CreateStaff(string name, string hash)
    {
        using var db = Open();
        using var cmd = Command(db, "INSERT INTO accounts(name,role,hash,stamp) VALUES($name,'Staff',$hash,$stamp) RETURNING id",
            ("name", name), ("hash", hash), ("stamp", Guid.NewGuid().ToString()));
        return (long)cmd.ExecuteScalar()!;
    }

    public bool EditStaff(long id, string name, string? hash)
    {
        using var db = Open();
        using var cmd = Command(db, """
          UPDATE accounts SET name=$name, hash=coalesce($hash,hash), stamp=$stamp WHERE id=$id AND role='Staff'
          """, ("id", id), ("name", name), ("hash", (object?)hash ?? DBNull.Value), ("stamp", Guid.NewGuid().ToString()));
        return cmd.ExecuteNonQuery() == 1;
    }

    public object Types()
    {
        using var db = Open();
        using var cmd = Command(db, "SELECT id,name FROM types ORDER BY name");
        using var reader = cmd.ExecuteReader();
        var result = new List<object>();
        while (reader.Read()) result.Add(new { id = reader.GetInt64(0), name = reader.GetString(1) });
        return result;
    }

    public long CreateType(string name)
    {
        using var db = Open();
        using var cmd = Command(db, "INSERT INTO types(name) VALUES($name) RETURNING id", ("name", name));
        return (long)cmd.ExecuteScalar()!;
    }

    public long CreateItem(string name, long typeId)
    {
        using var db = Open();
        using var cmd = Command(db, "INSERT INTO items(name,type) VALUES($name,$type) RETURNING id", ("name", name), ("type", typeId));
        return (long)cmd.ExecuteScalar()!;
    }

    public List<Item> Items()
    {
        using var db = Open();
        using var cmd = Command(db, """
          SELECT i.id,i.name,t.id,t.name,b.unit,b.balance FROM items i JOIN types t ON t.id=i.type
          LEFT JOIN balances b ON b.item=i.id ORDER BY i.name,i.id
          """);
        using var reader = cmd.ExecuteReader();
        var items = new Dictionary<long, Item>();
        while (reader.Read())
        {
            var id = reader.GetInt64(0);
            if (!items.TryGetValue(id, out var item))
            {
                item = new(id, reader.GetString(1), reader.GetInt64(2), reader.GetString(3), Units.ToDictionary(unit => unit, _ => 0L));
                items.Add(id, item);
            }
            if (!reader.IsDBNull(4)) item.Balances[reader.GetString(4)] = reader.GetInt64(5);
        }
        return [.. items.Values];
    }

    public long Adjust(long item, string unit, long delta, string actor, string note)
    {
        using var db = Open();
        using var tx = db.BeginTransaction(deferred: false);
        using var existing = Command(db, "SELECT EXISTS(SELECT 1 FROM items WHERE id=$item)", ("item", item));
        existing.Transaction = tx;
        if ((long)existing.ExecuteScalar()! == 0) throw new StockConflict("Item does not exist.");
        using var read = Command(db, "SELECT balance FROM balances WHERE item=$item AND unit=$unit", ("item", item), ("unit", unit));
        read.Transaction = tx;
        var balance = (read.ExecuteScalar() as long? ?? 0L) + delta;
        if (balance is < 0 or > 1_000_000_000) throw new StockConflict("The adjustment would put stock outside its allowed range.");
        using var write = Command(db, """
          INSERT INTO balances(item,unit,balance) VALUES($item,$unit,$balance)
            ON CONFLICT(item,unit) DO UPDATE SET balance=excluded.balance;
          INSERT INTO journal(item,unit,delta,balance,actor,at,note)
            VALUES($item,$unit,$delta,$balance,$actor,$at,$note);
          """, ("item", item), ("unit", unit), ("balance", balance), ("delta", delta),
          ("actor", actor), ("at", DateTimeOffset.UtcNow.ToString("O")), ("note", note));
        write.Transaction = tx;
        write.ExecuteNonQuery();
        tx.Commit();
        return balance;
    }

    public List<Change> History(long? before)
    {
        using var db = Open();
        using var cmd = Command(db, """
          SELECT j.id,j.item,i.name,j.unit,j.delta,j.balance,j.actor,j.at,j.note
          FROM journal j JOIN items i ON i.id=j.item WHERE j.id < $before ORDER BY j.id DESC LIMIT 100
          """, ("before", before ?? long.MaxValue));
        using var reader = cmd.ExecuteReader();
        var changes = new List<Change>();
        while (reader.Read()) changes.Add(new(reader.GetInt64(0), reader.GetInt64(1), reader.GetString(2),
            reader.GetString(3), reader.GetInt64(4), reader.GetInt64(5), reader.GetString(6), reader.GetString(7), reader.GetString(8)));
        return changes;
    }
}
