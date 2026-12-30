export const getTrustDesignation = (rawRating, rawTotalReviews) => {
  const rating = Number(rawRating) || 0;
  const totalReviews = Number(rawTotalReviews) || 0;

  if (totalReviews === 0) {
    return {
      title: 'New Account',
      tier: 'NEW',
      color: '#475569',
      bg: '#F1F5F9',
    };
  }

  if (totalReviews < 5) {
    return {
      title: 'Emerging Trader',
      tier: 'EMERGING',
      color: '#0369A1',
      bg: '#E0F2FE',
    };
  }

  if (rating >= 4.7) {
    return {
      title: 'Premier Verified',
      tier: 'PREMIER',
      color: '#047857',
      bg: '#DCFCE7',
    };
  }

  if (rating >= 4.0) {
    return {
      title: 'Reliable Partner',
      tier: 'RELIABLE',
      color: '#0284C7',
      bg: '#E0F2FE',
    };
  }

  if (rating >= 3.0) {
    return {
      title: 'Standard Standing',
      tier: 'STANDARD',
      color: '#B45309',
      bg: '#FEF3C7',
    };
  }

  return {
    title: 'High Trade Risk',
    tier: 'CAUTION',
    color: '#B91C1C',
    bg: '#FEE2E2',
  };
};