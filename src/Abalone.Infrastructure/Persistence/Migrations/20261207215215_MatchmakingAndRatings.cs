using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Abalone.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class MatchmakingAndRatings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "NormalizedPublicUsername",
                table: "Players",
                type: "character varying(24)",
                maxLength: 24,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "PublicUsername",
                table: "Players",
                type: "character varying(24)",
                maxLength: 24,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "RankedDraws",
                table: "Players",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "RankedLosses",
                table: "Players",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "RankedWins",
                table: "Players",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "Rating",
                table: "Players",
                type: "integer",
                nullable: false,
                defaultValue: 1200);

            migrationBuilder.AddColumn<string>(
                name: "MatchMode",
                table: "Games",
                type: "character varying(8)",
                maxLength: 8,
                nullable: false,
                defaultValue: "private");

            migrationBuilder.CreateTable(
                name: "GameRatingHistory",
                columns: table => new
                {
                    GameId = table.Column<Guid>(type: "uuid", nullable: false),
                    PlayerId = table.Column<Guid>(type: "uuid", nullable: false),
                    Before = table.Column<int>(type: "integer", nullable: false),
                    After = table.Column<int>(type: "integer", nullable: false),
                    AtUtc = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_GameRatingHistory", x => new { x.GameId, x.PlayerId });
                    table.ForeignKey(
                        name: "FK_GameRatingHistory_Games_GameId",
                        column: x => x.GameId,
                        principalTable: "Games",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_GameRatingHistory_Players_PlayerId",
                        column: x => x.PlayerId,
                        principalTable: "Players",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_Players_NormalizedPublicUsername",
                table: "Players",
                column: "NormalizedPublicUsername",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_GameRatingHistory_PlayerId_AtUtc",
                table: "GameRatingHistory",
                columns: new[] { "PlayerId", "AtUtc" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "GameRatingHistory");

            migrationBuilder.DropIndex(
                name: "IX_Players_NormalizedPublicUsername",
                table: "Players");

            migrationBuilder.DropColumn(
                name: "NormalizedPublicUsername",
                table: "Players");

            migrationBuilder.DropColumn(
                name: "PublicUsername",
                table: "Players");

            migrationBuilder.DropColumn(
                name: "RankedDraws",
                table: "Players");

            migrationBuilder.DropColumn(
                name: "RankedLosses",
                table: "Players");

            migrationBuilder.DropColumn(
                name: "RankedWins",
                table: "Players");

            migrationBuilder.DropColumn(
                name: "Rating",
                table: "Players");

            migrationBuilder.DropColumn(
                name: "MatchMode",
                table: "Games");
        }
    }
}
