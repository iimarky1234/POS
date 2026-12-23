import { describe, expect, it } from 'vitest';
import {
  buildProductSearchFields,
  filterAndSortByProductSearch,
  prepareProductSearchQuery,
  scoreProductSearch,
  tokenizeSearchText,
} from '../productSearch.ts';

type SearchProductInput = Parameters<typeof buildProductSearchFields>[0];

function makeProduct(
  name: string,
  overrides: Partial<SearchProductInput> = {}
): SearchProductInput {
  return {
    name,
    category: overrides.category ?? 'Khác',
    sku: overrides.sku ?? '',
    barcode: overrides.barcode ?? '',
    units: overrides.units ?? [],
  };
}

describe('productSearch', () => {
  it('tokenizes diameter symbols, separators, and letter-digit boundaries', () => {
    expect(tokenizeSearchText('Ống Ø49')).toEqual(['ong', 'phi', '49']);
    expect(tokenizeSearchText('Ống φ49mm')).toEqual(['ong', 'phi', '49mm', '49', 'mm']);
    expect(tokenizeSearchText('Nối giảm 27-21mm')).toEqual([
      'noi',
      'giam',
      '27',
      '21mm',
      '21',
      'mm',
    ]);
    expect(tokenizeSearchText('Nước 1.5L 27×21 27x21')).toEqual([
      'nuoc',
      '1.5l',
      '1.5',
      'l',
      '27',
      '21',
      '27x21',
      'x',
    ]);
    expect(tokenizeSearchText('Gạo ST25')).toEqual(['gao', 'st25', 'st', '25']);
  });

  it('matches forgiving Vietnamese, reordered words, and unit boundaries', () => {
    const pipe49 = makeProduct('Ống PVC nối 49mm dày');
    const pipe49Space = makeProduct('Ống PVC nối 49 mm dày');
    const pipe49Phi = makeProduct('Ống PVC nối Ø49 dày');
    const coca = makeProduct('Nước ngọt Coca-Cola 320ml');
    const noodles = makeProduct('Mì tôm Hảo Hảo Tôm Chua Cay');
    const reducer = makeProduct('Nối giảm 27-21mm');

    expect(
      filterAndSortByProductSearch([pipe49], buildProductSearchFields, 'Ong noi day 49')
    ).toEqual([pipe49]);

    expect(
      filterAndSortByProductSearch(
        [pipe49Space, pipe49Phi],
        buildProductSearchFields,
        'ong noi 49mm'
      )
    ).toEqual([pipe49Space, pipe49Phi]);

    expect(
      filterAndSortByProductSearch([coca], buildProductSearchFields, 'coca 320')
    ).toEqual([coca]);

    expect(
      filterAndSortByProductSearch([noodles], buildProductSearchFields, 'mi hao')
    ).toEqual([noodles]);

    expect(
      filterAndSortByProductSearch([reducer], buildProductSearchFields, 'noi 27 21')
    ).toEqual([reducer]);
  });

  it('keeps numeric tokens exact and does not match 49 against 490 or 149', () => {
    const p49 = makeProduct('Ống PVC 49mm');
    const p490 = makeProduct('Ống PVC 490mm');
    const p149 = makeProduct('Ống PVC 149mm');

    const matches = filterAndSortByProductSearch(
      [p490, p149, p49],
      buildProductSearchFields,
      'ong 49'
    );
    expect(matches).toEqual([p49]);
  });

  it('supports safe 1-edit typo tolerance only for words of length >= 4', () => {
    const sunsilk = makeProduct('Dầu gội Sunsilk');
    const bo = makeProduct('Bò cụng');

    expect(
      filterAndSortByProductSearch([sunsilk], buildProductSearchFields, 'sunsik')
    ).toEqual([sunsilk]);

    expect(filterAndSortByProductSearch([bo], buildProductSearchFields, 'co')).toEqual(
      []
    );
  });

  it('ranks exact barcode/SKU > exact phrase > all-exact tokens > prefix/fuzzy/category', () => {
    const exactBarcode = makeProduct('Sản phẩm khác A', {
      barcode: 'dau goi sunsilk',
    });
    const exactSku = makeProduct('Sản phẩm khác B', {
      sku: 'dau goi sunsilk',
    });
    const exactPhrase = makeProduct('Dầu gội Sunsilk mềm mượt');
    const allExactTokens = makeProduct('Sunsilk dầu gội dưỡng ẩm');
    const prefixMatch = makeProduct('Sunsilky dầu gội dưỡng ẩm');
    const fuzzyMatch = makeProduct('Sunslik dầu gội dưỡng ẩm');
    const categoryMatch = makeProduct('Dầu gội dưỡng ẩm', {
      category: 'Sunsilk',
    });

    const query = prepareProductSearchQuery('dau goi sunsilk');
    const scores = {
      exactBarcode: scoreProductSearch(buildProductSearchFields(exactBarcode), query),
      exactSku: scoreProductSearch(buildProductSearchFields(exactSku), query),
      exactPhrase: scoreProductSearch(buildProductSearchFields(exactPhrase), query),
      allExactTokens: scoreProductSearch(
        buildProductSearchFields(allExactTokens),
        query
      ),
      prefixMatch: scoreProductSearch(buildProductSearchFields(prefixMatch), query),
      fuzzyMatch: scoreProductSearch(buildProductSearchFields(fuzzyMatch), query),
      categoryMatch: scoreProductSearch(buildProductSearchFields(categoryMatch), query),
    };

    expect(scores.exactBarcode).toBe(1000);
    expect(scores.exactSku).toBe(950);
    expect(scores.exactBarcode).toBeGreaterThan(scores.exactSku);
    expect(scores.exactSku).toBeGreaterThan(scores.exactPhrase);
    expect(scores.exactPhrase).toBeGreaterThan(scores.allExactTokens);
    expect(scores.allExactTokens).toBeGreaterThan(scores.prefixMatch);
    expect(scores.prefixMatch).toBeGreaterThan(scores.fuzzyMatch);
    expect(scores.allExactTokens).toBeGreaterThan(scores.categoryMatch);

    const ranked = filterAndSortByProductSearch(
      [
        categoryMatch,
        fuzzyMatch,
        prefixMatch,
        allExactTokens,
        exactPhrase,
        exactSku,
        exactBarcode,
      ],
      buildProductSearchFields,
      'dau goi sunsilk'
    );
    expect(ranked[0]).toBe(exactBarcode);
    expect(ranked[1]).toBe(exactSku);
    expect(ranked[2]).toBe(exactPhrase);
    expect(ranked[3]).toBe(allExactTokens);
  });
});
