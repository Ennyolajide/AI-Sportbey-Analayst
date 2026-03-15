/**
 * Mathematical Edge Calculator
 * 
 * In TypeScript, we can define the types of arguments and return values.
 * Here, `probability` and `odds` are both `number`, and the function returns a `number`.
 * 
 * Formula: Edge = Probability - (1 / Odds)
 * A positive edge indicates a "value bet".
 */
export function calculateEdge(probability: number, odds: number): number {
    if (odds === 0) return 0; // Prevent division by zero
    const impliedProbability = 1 / odds;
    return probability - impliedProbability;
}

/**
 * Converts decimal odds to implied probability percentage.
 * Example: 2.0 odds -> 50% probability
 */
export function oddsToProbability(odds: number): number {
    if (odds <= 0) return 0;
    return (1 / odds) * 100;
}
