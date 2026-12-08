const ethereumTokens: Readonly<Record<string, readonly [image: string, name: string]>> = {
  'native:eth': ['eth.png', 'Ether'],
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': ['usdc.png', 'USD Coin'],
  '0xae7ab96520de3a18e5e111b5eaab095312d7fe84': ['steth.png', 'Lido Staked Ether'],
  '0x514910771af9ca656af840dff83e8264ecf986ca': ['link.png', 'Chainlink'],
  '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984': ['uni.png', 'Uniswap'],
  '0xb50721bcf8d664c30412cfbc6cf7a15145234ad1': ['arb.png', 'Arbitrum'],
  '0x6982508145454ce325ddbe47a25d4ec3d2311933': ['pepe.png', 'Pepe'],
  '0xdac17f958d2ee523a2206206994597c13d831ec7': ['usdt.png', 'Tether'],
  '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599': ['wbtc.png', 'Wrapped Bitcoin'],
  '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2': ['weth.png', 'Wrapped Ether'],
  '0x6b175474e89094c44da98b954eedeac495271d0f': ['dai.png', 'Dai'],
  '0xdc035d45d973e3ec169d2276ddab16f1e407384f': ['usds.webp', 'USDS'],
  '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9': ['aave.png', 'Aave'],
  '0x95ad61b0a150d79219dcf64e1e6cc01f0b64c4ce': ['shib.png', 'Shiba Inu'],
  '0xd533a949740bb3306d119cc777fa900ba034cd52': ['crv.png', 'Curve DAO'],
  '0xc18360217d8f7ab5e7c516566761ea12ce7f9d72': ['ens.jpg', 'Ethereum Name Service'],
  '0xb03eef386a61b5b462051636001485fffdd3d843': ['america.jpg', 'America Party'],
  '0x45510db2481353178db5abb87c96805fadad0724': ['ftmx.png', 'FTMTOKEN'],
  '0x9abfc0f085c82ec1be31d30843965fcc63053ffe': ['qstar.jpg', 'QSTAR'],
  '0x24da31e7bb182cb2cabfef1d88db19c2ae1f5572': ['shik.png', 'Shikoku Inu'],
  '0xba386a4ca26b85fd057ab1ef86e3dc7bdeb5ce70': ['jesus.png', 'Jesus Coin'],
  '0x232fb065d9d24c34708eedbf03724f2e95abe768': ['sheesha.png', 'Sheesha Finance'],
};

export function tokenKey(tokenAddress: string | undefined, symbol: string) {
  const address = tokenAddress?.toLowerCase() ?? '';
  const nativeEther = symbol.toUpperCase() === 'ETH' && ['', 'eth', 'native:eth', '0x0000000000000000000000000000000000000000', '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'].includes(address);
  return nativeEther ? 'native:eth' : address || `symbol:${symbol.toLowerCase()}`;
}

export function knownTokenName(tokenAddress: string | undefined, symbol: string) {
  return ethereumTokens[tokenKey(tokenAddress, symbol)]?.[1];
}

export function TokenMark({ tokenAddress, symbol }: { tokenAddress?: string; symbol: string }) {
  const image = ethereumTokens[tokenKey(tokenAddress, symbol)]?.[0];
  return image
    ? <img className="balance-token-icon" src={`/token-icons/${image}`} alt="" width={18} height={18} />
    : <span className="balance-token-icon balance-token-initial" aria-hidden="true">{symbol.slice(0, 1)}</span>;
}
