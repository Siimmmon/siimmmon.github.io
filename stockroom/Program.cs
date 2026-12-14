using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.FileProviders;

SQLitePCL.Batteries_V2.Init();
var builder = WebApplication.CreateBuilder(args);
var database = Path.GetFullPath(builder.Configuration["STOCK_DB"] ?? "data/inventory.db");
var web = Path.GetFullPath(builder.Configuration["STOCK_WEB"] ?? "wwwroot");
var secret = builder.Configuration["STOCK_SETUP_CODE"];
var cookieId = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(database)))[..16];
Directory.CreateDirectory(Path.GetDirectoryName(database)!);
var store = new StockStore(database);
store.Initialize();
var hasher = new PasswordHasher<string>();
var unknownHash = hasher.HashPassword("", Convert.ToHexString(RandomNumberGenerator.GetBytes(24)));

builder.WebHost.UseUrls("http://127.0.0.1:" + (builder.Configuration["STOCK_PORT"] ?? "0"));
builder.Services.AddAuthentication(CookieAuthenticationDefaults.AuthenticationScheme).AddCookie(options =>
{
    options.Cookie.Name = "AiOfficeStock." + cookieId;
    options.Cookie.HttpOnly = true;
    options.Cookie.SameSite = SameSiteMode.Strict;
    options.Cookie.SecurePolicy = CookieSecurePolicy.SameAsRequest;
    options.ExpireTimeSpan = TimeSpan.FromHours(8);
    options.SlidingExpiration = false;
    options.Events.OnValidatePrincipal = context =>
    {
        var name = context.Principal?.Identity?.Name;
        if (name is null || store.FindAccount(name)?.Stamp != context.Principal?.FindFirstValue("stamp"))
            context.RejectPrincipal();
        return Task.CompletedTask;
    };
    options.Events.OnRedirectToLogin = context => { context.Response.StatusCode = 401; return Task.CompletedTask; };
    options.Events.OnRedirectToAccessDenied = context => { context.Response.StatusCode = 403; return Task.CompletedTask; };
});
builder.Services.AddAuthorization();
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = 429;
    options.AddPolicy("sign-in", context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "local",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = 15, Window = TimeSpan.FromMinutes(1) }));
});
var app = builder.Build();
app.Use(async (context, next) =>
{
    if (context.Request.Host.Host != "127.0.0.1")
    {
        context.Response.StatusCode = 403;
        return;
    }
    context.Response.Headers["X-Content-Type-Options"] = "nosniff";
    context.Response.Headers["Referrer-Policy"] = "no-referrer";
    context.Response.Headers["Content-Security-Policy"] =
        "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'";
    context.Response.Headers.CacheControl = "no-store";
    if (context.Request.Path.StartsWithSegments("/api") && !HttpMethods.IsGet(context.Request.Method))
    {
        var origin = context.Request.Headers.Origin.ToString();
        if ((origin.Length != 0 && origin != context.Request.Scheme + "://" + context.Request.Host) ||
            !context.Request.HasJsonContentType())
        {
            context.Response.StatusCode = 403;
            await context.Response.WriteAsJsonAsync(new { error = "A same-origin JSON request is required." });
            return;
        }
    }
    try { await next(); }
    catch (StockConflict error)
    {
        context.Response.StatusCode = 409;
        await context.Response.WriteAsJsonAsync(new { error = error.Message });
    }
    catch (SqliteException error) when (error.SqliteErrorCode == 19)
    {
        context.Response.StatusCode = 409;
        await context.Response.WriteAsJsonAsync(new { error = "A name already exists, or a referenced record is invalid." });
    }
});
app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();
if (Directory.Exists(web))
{
    app.UseStaticFiles(new StaticFileOptions { FileProvider = new PhysicalFileProvider(web) });
    app.MapGet("/", () => Results.File(Path.Combine(web, "index.html"), "text/html; charset=utf-8"));
}
app.MapGet("/health", () => Results.Ok(new { status = "ready" }));
app.MapGet("/api/setup", () => Results.Ok(new { needed = !store.HasAdmin() }));
app.MapPost("/api/setup", (Setup body) =>
{
    if (string.IsNullOrEmpty(secret) || string.IsNullOrEmpty(body.Code) ||
        !CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(secret), Encoding.UTF8.GetBytes(body.Code)))
        return Results.Json(new { error = "Invalid setup code." }, statusCode: 403);
    if (!ValidName(body.Name) || !ValidPassword(body.Password)) return InvalidAccount();
    return store.Setup(body.Name!.Trim(), hasher.HashPassword(body.Name.Trim(), body.Password!)) ?
        Results.Ok(new { created = true }) : Results.Conflict(new { error = "Setup was already completed." });
}).RequireRateLimiting("sign-in");
app.MapPost("/api/login", async (Credentials body, HttpContext context) =>
{
    if (!ValidName(body.Name) || string.IsNullOrEmpty(body.Password) || body.Password.Length > 128)
        return Results.Json(new { error = "Invalid login." }, statusCode: 401);
    var account = store.FindAccount(body.Name!.Trim());
    var verified = hasher.VerifyHashedPassword(account?.Name ?? "", account?.PasswordHash ?? unknownHash, body.Password);
    if (account is null || verified == PasswordVerificationResult.Failed)
        return Results.Json(new { error = "Invalid login." }, statusCode: 401);
    var claims = new[] { new Claim(ClaimTypes.Name, account.Name), new Claim(ClaimTypes.Role, account.Role),
        new Claim("stamp", account.Stamp) };
    await context.SignInAsync(new ClaimsPrincipal(new ClaimsIdentity(claims, CookieAuthenticationDefaults.AuthenticationScheme)));
    return Results.Ok(new { account.Name, account.Role });
}).RequireRateLimiting("sign-in");

var secure = app.MapGroup("/api").RequireAuthorization();
secure.MapGet("/me", (ClaimsPrincipal user) => Results.Ok(new { name = user.Identity!.Name,
    role = user.FindFirstValue(ClaimTypes.Role) }));
secure.MapPost("/logout", async (HttpContext context) => { await context.SignOutAsync(); return Results.NoContent(); });
secure.MapGet("/accounts", () => Results.Ok(store.Accounts())).RequireAuthorization(policy => policy.RequireRole("Admin"));
secure.MapPost("/accounts", (Credentials body) =>
{
    if (!ValidName(body.Name) || !ValidPassword(body.Password)) return InvalidAccount();
    return Results.Ok(new { id = store.CreateStaff(body.Name!.Trim(), hasher.HashPassword(body.Name.Trim(), body.Password!)) });
}).RequireAuthorization(policy => policy.RequireRole("Admin"));
secure.MapPut("/accounts/{id:long}", (long id, Credentials body) =>
{
    if (!ValidName(body.Name) || (body.Password != null && !ValidPassword(body.Password))) return InvalidAccount();
    return store.EditStaff(id, body.Name!.Trim(), body.Password is null ? null : hasher.HashPassword(body.Name.Trim(), body.Password)) ?
        Results.NoContent() : Results.NotFound(new { error = "Staff account not found." });
}).RequireAuthorization(policy => policy.RequireRole("Admin"));
secure.MapGet("/types", () => Results.Ok(store.Types()));
secure.MapPost("/types", (NameInput body) => ValidName(body.Name) ?
    Results.Ok(new { id = store.CreateType(body.Name!.Trim()) }) : Results.BadRequest(new { error = "Enter a type name within 80 characters." }))
    .RequireAuthorization(policy => policy.RequireRole("Admin"));
secure.MapGet("/items", () => Results.Ok(store.Items()));
secure.MapPost("/items", (ItemInput body) => ValidName(body.Name) && body.TypeId > 0 ?
    Results.Ok(new { id = store.CreateItem(body.Name!.Trim(), body.TypeId) }) :
    Results.BadRequest(new { error = "Enter an item name and select an item type." }))
    .RequireAuthorization(policy => policy.RequireRole("Admin"));
secure.MapPost("/adjustments", (Adjust body, ClaimsPrincipal user) =>
{
    if (body.ItemId < 1 || body.Unit is null || !StockStore.Units.Contains(body.Unit) ||
        body.Delta is < -1_000_000 or > 1_000_000 or 0 || body.Note?.Length > 250)
        return Results.BadRequest(new { error = "Select an item and unit, then enter a non-zero whole number." });
    return Results.Ok(new { balance = store.Adjust(body.ItemId, body.Unit, body.Delta,
        user.Identity!.Name!, body.Note?.Trim() ?? "") });
});
secure.MapGet("/history", (long? before) => Results.Ok(store.History(before)));
app.Run();

static bool ValidName(string? name) => name?.Trim().Length is > 0 and <= 80 && !name.Any(char.IsControl);
static bool ValidPassword(string? password) => password?.Length is >= 12 and <= 128;
static IResult InvalidAccount() => Results.BadRequest(new { error = "Enter a name up to 80 characters and a password of 12–128 characters." });

sealed record Credentials(string? Name, string? Password);
sealed record Setup(string? Name, string? Password, string? Code);
sealed record NameInput(string? Name);
sealed record ItemInput(string? Name, long TypeId);
sealed record Adjust(long ItemId, string? Unit, long Delta, string? Note);
