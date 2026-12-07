namespace Abalone.Application.Games;

public static class EloRating
{
    public const int Initial = 1_200;
    public const int KFactor = 32;

    public static int Change(int rating, int opponentRating, double score)
    {
        var expectation = 1 / (1 + Math.Pow(10, ((double)opponentRating - rating) / 400));
        return (int)Math.Round(KFactor * (score - expectation), MidpointRounding.AwayFromZero);
    }
}
