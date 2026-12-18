import { CmsSeoEditor } from '../../seo/dashboard/cms-seo-editor';
import {
    api,
    Button,
    defineDashboardExtension,
    Input,
    Label,
    Page,
    PageBlock,
    PageLayout,
    PageTitle,
    Switch,
    Textarea,
    toast,
    useMutation,
    useQuery,
    useQueryClient,
    AssetPickerDialog,
} from '@vendure/dashboard';

import { useEffect, useState, type DragEvent } from 'react';

import {
    cmsPageQuery,
    cmsPagesQuery,
    cmsProductsQuery,
    createCmsPageMutation,
    createCmsSectionMutation,
    deleteCmsPageMutation,
    deleteCmsSectionMutation,
    updateCmsPageMutation,
    updateCmsSectionMutation,
} from './graphql/cms-pages';
import {
    Link, useNavigate, useParams,
} from '@tanstack/react-router';


type HeroSlideContent = {
  badge: string;
  title: string;
  subtitle: string;
  link: string;
};

const DEFAULT_HERO_CONTENT: HeroSlideContent[] = [
  { badge: 'Just Dropped', title: 'Joy in every little moment', subtitle: 'Thoughtful essentials for happier pets', link: '/shop' },
  { badge: 'Everyday Favourites', title: 'Made for tails that never stop', subtitle: 'Food, play and care—all in one place', link: '/shop' },
  { badge: 'The PetsUpRight Edit', title: 'Everything they love', subtitle: 'Chosen with care for every companion', link: '/shop' },
  { badge: 'Play Collection', title: 'Let the good times roll', subtitle: 'Toys for curious minds and happy paws', link: '/shop?category=toys' },
  { badge: 'Comfort Collection', title: 'Feels just like home', subtitle: 'Cosy picks for naps, cuddles and slow days', link: '/shop' },
];

const POLICY_COMPONENT_LABELS: Record<string, string> = {
    'cancellation-policy': 'Cancellation Policy',
    'return-policy': 'Return Policy',
    'refund-policy': 'Refund Policy',
};
const POLICY_COMPONENT_TYPES = Object.keys(POLICY_COMPONENT_LABELS);
const CONTACT_DETAILS_COMPONENT_TYPE = 'contact-details';
const POLICIES_PAGE_COMPONENT_LABELS: Record<string, string> = {
    ...POLICY_COMPONENT_LABELS,
    [CONTACT_DETAILS_COMPONENT_TYPE]: 'Contact Details',
};
const POLICIES_PAGE_COMPONENT_TYPES = [
    ...POLICY_COMPONENT_TYPES,
    CONTACT_DETAILS_COMPONENT_TYPE,
];

defineDashboardExtension({
    routes: [
        {
            path: '/cms/pages',

            loader: () => ({
                breadcrumb: 'Pages',
            }),

            navMenuItem: {
                id: 'cms-pages',
                title: 'Pages',
                sectionId: 'catalog',
            },

            component: () => {
                const queryClient = useQueryClient();
                const navigate = useNavigate();
                const [createFormOpen, setCreateFormOpen] = useState(false);
                const [newPageTitle, setNewPageTitle] = useState('');
                const [newPageSlug, setNewPageSlug] = useState('');
                const [newPagePublished, setNewPagePublished] = useState(false);

                const { data, isLoading, error } = useQuery({
                    queryKey: ['cms-pages'],
                    queryFn: () => api.query(cmsPagesQuery),
                });

                const createPage = useMutation({
                    mutationFn: async () => {
                        const title = newPageTitle.trim();
                        const slug = newPageSlug.trim().toLowerCase();

                        if (!title || !slug) {
                            throw new Error('Title and slug are required');
                        }

                        return api.mutate(createCmsPageMutation, {
                            input: {
                                title,
                                slug,
                                isPublished: newPagePublished,
                            },
                        });
                    },
                    onSuccess: async () => {
                        await queryClient.invalidateQueries({
                            queryKey: ['cms-pages'],
                        });
                        setCreateFormOpen(false);
                        setNewPageTitle('');
                        setNewPageSlug('');
                        setNewPagePublished(false);
                        toast.success('CMS page created');
                    },
                    onError: (mutationError: Error) => {
                        toast.error('Failed to create CMS page', {
                            description: mutationError.message,
                        });
                    },
                });

                const deletePage = useMutation({
                    mutationFn: (pageId: string) =>
                        api.mutate(deleteCmsPageMutation, {
                            id: pageId,
                        }),
                    onSuccess: async () => {
                        await queryClient.invalidateQueries({
                            queryKey: ['cms-pages'],
                        });
                        toast.success('CMS page deleted');
                    },
                    onError: (mutationError: Error) => {
                        toast.error('Failed to delete CMS page', {
                            description: mutationError.message,
                        });
                    },
                });

                if (isLoading) {
                    return <p>Loading pages...</p>;
                }

                if (error) {
                    return <p>Failed to load CMS pages.</p>;
                }

                const pages = data?.cmsPages.items ?? [];

                return (
                    <Page pageId="cms-pages">
                        <PageTitle>CMS Pages</PageTitle>

                        <PageLayout>
                            <PageBlock
                                column="main"
                                blockId="cms-pages-content"
                            >
                                <div className="flex justify-between items-center mb-4">
                                    <h2>Pages</h2>

                                    <Button onClick={() => setCreateFormOpen(value => !value)}>
                                        {createFormOpen ? 'Cancel' : 'Create Page'}
                                    </Button>
                                </div>

                                {createFormOpen && (
                                    <form
                                        className="mb-6 border rounded-md p-4 space-y-4"
                                        onSubmit={event => {
                                            event.preventDefault();
                                            createPage.mutate();
                                        }}
                                    >
                                        <div className="grid gap-4 md:grid-cols-2">
                                            <div>
                                                <Label htmlFor="cms-page-title">Title</Label>
                                                <Input
                                                    id="cms-page-title"
                                                    value={newPageTitle}
                                                    placeholder="About Us"
                                                    onChange={event => setNewPageTitle(event.target.value)}
                                                />
                                            </div>
                                            <div>
                                                <Label htmlFor="cms-page-slug">Slug</Label>
                                                <Input
                                                    id="cms-page-slug"
                                                    value={newPageSlug}
                                                    placeholder="about-us"
                                                    onChange={event => setNewPageSlug(event.target.value)}
                                                />
                                            </div>
                                        </div>

                                        <label className="flex items-center gap-2 text-sm">
                                            <input
                                                type="checkbox"
                                                checked={newPagePublished}
                                                onChange={event => setNewPagePublished(event.target.checked)}
                                            />
                                            Publish immediately
                                        </label>

                                        <Button type="submit" disabled={createPage.isPending}>
                                            {createPage.isPending ? 'Creating...' : 'Create'}
                                        </Button>
                                    </form>
                                )}

                                {pages.length === 0 ? (
                                    <p>No CMS pages found.</p>
                                ) : (
                                    <div className="space-y-3">
                                        {pages.map(page => (
                                            <Link
                                                key={page.id}
                                                to="/cms/pages/$id"
                                                params={{
                                                    id: page.id,
                                                }}
                                                className="block border rounded-md p-4 hover:bg-muted"
                                            >
                                                <div className="font-medium">
                                                    {page.title}
                                                </div>

                                                <div className="text-sm text-muted-foreground">
                                                    /{page.slug}
                                                </div>

                                                <div className="flex items-center justify-between text-sm mt-1">
                                                    <span>
                                                        {page.isPublished ? 'Published' : 'Draft'}
                                                    </span>
                                                    <Button
                                                        type="button"
                                                        onClick={event => {
                                                            event.preventDefault();
                                                            event.stopPropagation();
                                                            if (window.confirm(`Delete ${page.title}?`)) {
                                                                deletePage.mutate(page.id);
                                                                navigate({ to: '/cms/pages' });
                                                            }
                                                        }}
                                                    >
                                                        Delete
                                                    </Button>
                                                </div>
                                            </Link>
                                        ))}
                                    </div>
                                )}
                            </PageBlock>
                        </PageLayout>
                    </Page>
                );
            },
        },
        {
            path: '/cms/pages/$id',

            loader: () => ({
                breadcrumb: 'Edit Page',
            }),

            component: () => {
                const { id } = useParams({
                    strict: false,
                }) as { id: string };

                const queryClient = useQueryClient();

                const [assetPickerOpen, setAssetPickerOpen] =
                    useState(false);
                const [assetPickerMode, setAssetPickerMode] =
                    useState<'hero' | 'happy-tails' | 'contact-hero' | 'contact-logo' | 'component-image' | 'category-image'>('hero');
                const [componentImageId, setComponentImageId] = useState<string | null>(null);
                const [categoryImageCode, setCategoryImageCode] =
                    useState<string | null>(null);
                const [componentFormOpen, setComponentFormOpen] = useState(false);
                const [componentType, setComponentType] = useState('text');

                const { data, isLoading, error } = useQuery({
                    queryKey: ['cms-page', id],
                    queryFn: () =>
                        api.query(cmsPageQuery, {
                            id,
                        }),
                });

                const {
                    data: productsData,
                    isLoading: productsLoading,
                } = useQuery({
                    queryKey: ['cms-products'],
                    queryFn: () =>
                        api.query(cmsProductsQuery, {
                            options: {
                                take: 100,
                            },
                        }),
                });

                const availableProducts = productsData?.products.items ?? [];

                // Do NOT return before useMutation()

                const page = data?.cmsPage;
                const isContactPage = ['contact', 'contact-us', 'contactus'].includes(
                    page?.slug?.toLowerCase() ?? '',
                );
                const isPoliciesPage = page?.slug === 'policies';
                const isReturnExchangePolicyPage = page?.slug === 'return-exchange-policy';

                const heroSection = page?.sections.find(
                    section => section.type === 'hero',
                );

                const happyTailsSection = page?.sections.find(
                    section => section.type === 'happy-tails',
                );

                const reviewsSection = page?.sections.find(
                    section => section.type === 'pawsitive-reviews',
                );

                const contactSection = page?.sections.find(
                    section => section.type === 'contact',
                );

                const productSections = page?.sections.filter(
                    section => section.type === 'products',
                ) ?? [];

                const [contactEmail, setContactEmail] = useState('');
                const [contactPhone, setContactPhone] = useState('');

                useEffect(() => {
                    setContactEmail(contactSection?.data?.email ?? '');
                    setContactPhone(contactSection?.data?.phone ?? '');
                }, [contactSection?.data?.email, contactSection?.data?.phone]);

                const [reviewDrafts, setReviewDrafts] = useState<any[]>([]);
                const [draggedItem, setDraggedItem] = useState<{
                    type: 'hero' | 'video' | 'review';
                    index: number;
                } | null>(null);
                const [draggedComponentIndex, setDraggedComponentIndex] = useState<number | null>(null);
                const [genericDrafts, setGenericDrafts] = useState<Record<string, any>>({});

                useEffect(() => {
                    setReviewDrafts(reviewsSection?.data?.reviews ?? []);
                    const drafts: Record<string, any> = {};
                    page?.sections
                        .filter(section =>
                            ['image', 'text', 'products', 'comfort-care', 'pet-category-images', ...POLICIES_PAGE_COMPONENT_TYPES].includes(section.type),
                        )
                        .forEach(section => {
                            drafts[section.id] = section.data ?? {};
                        });
                    setGenericDrafts(drafts);
                }, [reviewsSection?.data?.reviews, page?.sections]);

                const [heroContentDrafts, setHeroContentDrafts] =
                useState<HeroSlideContent[]>([]);

                useEffect(() => {
                const saved = heroSection?.data?.content ?? [];
                const images = heroSection?.data?.images ?? [];

                setHeroContentDrafts(
                    images.map((_: any, index: number) => ({
                    ...(DEFAULT_HERO_CONTENT[index % DEFAULT_HERO_CONTENT.length]!),
                    ...(saved[index] ?? {}),
                    })),
                );
                }, [heroSection?.id, heroSection?.data?.images, heroSection?.data?.content]);

                function updateHeroContent(
                index: number,
                field: keyof HeroSlideContent,
                value: string,
                ) {
                setHeroContentDrafts(current =>
                    current.map((item, itemIndex) =>
                    itemIndex === index ? { ...item, [field]: value } : item,
                    ),
                );
                }

                const saveHero = useMutation({
                    mutationFn: async (assets: any[]) => {
                        if (!page) {
                            throw new Error('CMS page not loaded');
                        }

                        if (assets.length < 3 || assets.length > 5) {
                            throw new Error('Select between 3 and 5 hero images');
                        }

                        const heroData = {
                        images: assets.map(asset => ({
                            source: asset.source,
                            preview: asset.preview,
                            assetId: asset.id,
                        })),
                        content: assets.map(
                            (_: any, index: number) =>
                            heroContentDrafts[index] ??
                            DEFAULT_HERO_CONTENT[index % DEFAULT_HERO_CONTENT.length]!,
                        ),
                        publishedImages: heroSection?.data?.publishedImages,
                        publishedContent: heroSection?.data?.publishedContent,
                        };

                        if (heroSection) {
                            return api.mutate(
                                updateCmsSectionMutation,
                                {
                                    input: {
                                        id: heroSection.id,
                                        data: heroData,
                                    },
                                },
                            );
                        }

                        return api.mutate(
                            createCmsSectionMutation,
                            {
                                input: {
                                    pageId: page.id,
                                    type: 'hero',
                                    position: 1,
                                    data: heroData,
                                },
                            },
                        );
                    },

                    onSuccess: async () => {
                        await queryClient.invalidateQueries({
                            queryKey: ['cms-page', id],
                        });

                        toast.success('Hero banner updated');
                    },

                    onError: (error: Error) => {
                        toast.error(
                            'Failed to update hero banner',
                            {
                                description: error.message,
                            },
                        );
                    },
                });

                const addComponent = useMutation({
                    mutationFn: async () => {
                        if (!page) {
                            throw new Error('CMS page not loaded');
                        }

                        const componentData: Record<string, any> = {
                            hero: { images: [], publishedImages: [] },
                            image: { image: '', preview: '', publishedImage: '' },
                            text: { text: '', publishedText: '' },
                            'happy-tails': { videos: [], publishedVideos: [] },
                            'pawsitive-reviews': { reviews: [], publishedReviews: [] },
                            products: {
                                title: 'New Arrivals',
                                products: [],
                                endDate: '',
                                publishedTitle: '',
                                publishedEndDate: '',
                                publishedProducts: [],
                            },
                            'pet-category-images': {
                                images: {},
                                publishedImages: {},
                            },
                            'comfort-care': {
                                eyebrow: 'Thoughtful pet care',
                                title: 'Everything for their',
                                titleAccent: 'happiest everyday.',
                                description:
                                    'From wholesome food to restful sleep, discover thoughtfully selected essentials for every part of your pet’s day.',
                                ctaLabel: 'Explore all products',
                                ctaLink: '/shop',
                                showcaseLabel: 'Comfort • Care • Joy',
                                showcaseTitle: 'Because they are not just pets.',
                                showcaseTitleAccent: 'They are family.',
                                showcaseDescription:
                                    'Everyday essentials chosen to bring better nutrition, comfort, wellness and play into your pet’s life.',
                                    showcasePoints: [
                                        { title: 'Carefully selected', description: 'Products made for pets' },
                                        { title: 'Made with care', description: 'For happier companions' },
                                        ],
                                        visualWords: ['Healthy', 'Happy', 'Loved'],
                                        showcaseImage: '/images/comfort-care/husky.webp',
                                        showcaseImageAlt: 'Happy Husky dog',
                                        visualNoteTitle: 'Pet-first choices',
                                        visualNoteDescription: 'For every kind of pet',
                                        messageImage: '/images/comfort-care/wagging-dog.webp',
                                        messageImageAlt: '',
                                        messageTitle: 'More care in every little moment.',
                                        messageSubtitle: 'Better choices for healthier and happier pets.',
                                        messageTags: ['Premium quality', 'Pet friendly', 'Everyday essentials'],
                                        showcaseLink: '/shop?collection=dog',
                                        showcaseButtonLabel: 'Shop dog products',
                                careItems: [
                                    {
                                    title: 'Premium Grooming',
                                    description: 'Gentle care for a fresh and healthy coat.',
                                    image: '/images/comfort-care/Premium-Grooming.png',
                                    className: 'item-grooming',
                                    number: '01',
                                    },
                                    {
                                    title: 'Premium Food',
                                    description: 'Wholesome nutrition for everyday energy.',
                                    image: '/images/comfort-care/Premium-Food.png',
                                    className: 'item-food',
                                    number: '02',
                                    },
                                    {
                                    title: 'Health Essentials',
                                    description: 'Thoughtful wellness support for happier pets.',
                                    image: '/images/comfort-care/health.png',
                                    className: 'item-health',
                                    number: '03',
                                    },
                                    {
                                    title: 'Cosy Beds',
                                    description: 'Comfortable spaces for peaceful sleep.',
                                    image: '/images/comfort-care/dog-beds.png',
                                    className: 'item-beds',
                                    number: '04',
                                    },
                                    {
                                    title: 'Playful Toys',
                                    description: 'Engaging play for active and curious minds.',
                                    image: '/images/comfort-care/toys.png',
                                    className: 'item-toys',
                                    number: '05',
                                    },
                                    {
                                    title: 'Walk Essentials',
                                    description: 'Reliable everyday gear for safer adventures.',
                                    image: '/images/comfort-care/Walk-Essentials.png',
                                    className: 'item-walk',
                                    number: '06',
                                    },
                                ],
                                },
                            contact: {
                                heroImage: '',
                                logoImage: '',
                                email: '',
                                phone: '',
                                publishedHeroImage: '',
                                publishedLogoImage: '',
                            },
                        };

                        return api.mutate(createCmsSectionMutation, {
                            input: {
                                pageId: page.id,
                                type: componentType,
                                position: (page.sections?.length ?? 0) + 1,
                                data: componentData[componentType] ?? {},
                            },
                        });
                    },
                    onSuccess: async () => {
                        await queryClient.invalidateQueries({
                            queryKey: ['cms-page', id],
                        });
                        setComponentFormOpen(false);
                        toast.success('Component added');
                    },
                    onError: (mutationError: Error) => {
                        toast.error('Failed to add component', {
                            description: mutationError.message,
                        });
                    },
                });

                const deleteComponent = useMutation({
                    mutationFn: (sectionId: string) =>
                        api.mutate(deleteCmsSectionMutation, {
                            id: sectionId,
                        }),
                    onSuccess: async () => {
                        await queryClient.invalidateQueries({
                            queryKey: ['cms-page', id],
                        });
                        toast.success('Component deleted');
                    },
                    onError: (mutationError: Error) => {
                        toast.error('Failed to delete component', {
                            description: mutationError.message,
                        });
                    },
                });

                const reorderHero = useMutation({
                mutationFn: async ({
                    images,
                    content,
                }: {
                    images: any[];
                    content: HeroSlideContent[];
                }) => {
                    if (!heroSection) {
                    throw new Error('Hero section not found');
                    }

                    return api.mutate(updateCmsSectionMutation, {
                    input: {
                        id: heroSection.id,
                        data: {
                        ...heroSection.data,
                        images,
                        content,
                        },
                    },
                    });
                },
                onSuccess: () => {
                    queryClient.invalidateQueries({ queryKey: ['cms-page', id] });
                },
                onError: (error: Error) => {
                    toast.error('Failed to reorder hero images', {
                    description: error.message,
                    });
                },
                });

                const saveHappyTails = useMutation({
                    mutationFn: async (assets: any[]) => {
                        if (!page || assets.length < 6 || assets.length > 10) {
                            throw new Error('Select between 6 and 10 video assets');
                        }

                        if (assets.some(asset => asset.mimeType && !asset.mimeType.startsWith('video/'))) {
                            throw new Error('Only video assets can be added to Happy Tails');
                        }

                        const videos = assets.map((asset, index) => ({
                            title: asset.name || `Happy tail ${index + 1}`,
                            video: asset.source,
                            thumb: asset.preview || asset.source,
                            assetId: asset.id,
                        }));

                        const data = {
                            videos,
                            publishedVideos: happyTailsSection?.data?.publishedVideos,
                        };

                        if (happyTailsSection) {
                            return api.mutate(updateCmsSectionMutation, {
                                input: { id: happyTailsSection.id, data },
                            });
                        }

                        return api.mutate(createCmsSectionMutation, {
                            input: {
                                pageId: page.id,
                                type: 'happy-tails',
                                position: 5,
                                data,
                            },
                        });
                    },
                    onSuccess: async () => {
                        await queryClient.invalidateQueries({
                            queryKey: ['cms-page', id],
                        });
                        toast.success('Happy Tails videos updated');
                    },
                    onError: (error: Error) => {
                        toast.error('Failed to update Happy Tails videos', {
                            description: error.message,
                        });
                    },
                });

                const reorderVideos = useMutation({
                    mutationFn: async (videos: any[]) => {
                        if (!happyTailsSection) {
                            throw new Error('Happy Tails section not found');
                        }

                        return api.mutate(updateCmsSectionMutation, {
                            input: {
                                id: happyTailsSection.id,
                                data: {
                                    ...happyTailsSection.data,
                                    videos,
                                },
                            },
                        });
                    },
                    onSuccess: () => {
                        queryClient.invalidateQueries({ queryKey: ['cms-page', id] });
                    },
                    onError: (error: Error) => {
                        toast.error('Failed to reorder videos', {
                            description: error.message,
                        });
                    },
                });

                const saveReviews = useMutation({
                    mutationFn: async () => {
                        if (!page || reviewDrafts.length === 0) {
                            throw new Error('Add at least one review');
                        }

                        const reviews = reviewDrafts.map(review => ({
                            name: review.name.trim(),
                            text: review.text.trim(),
                            rating: Number(review.rating),
                        }));

                        if (reviews.some(review => !review.name || !review.text)) {
                            throw new Error('Every review needs a name and review text');
                        }

                        if (reviews.some(review => review.rating < 0 || review.rating > 5 || review.rating % 0.5 !== 0)) {
                            throw new Error('Ratings must be between 0 and 5 in half-star steps');
                        }

                        const data = {
                            reviews,
                            publishedReviews: reviewsSection?.data?.publishedReviews,
                        };

                        if (reviewsSection) {
                            return api.mutate(updateCmsSectionMutation, {
                                input: { id: reviewsSection.id, data },
                            });
                        }

                        return api.mutate(createCmsSectionMutation, {
                            input: {
                                pageId: page.id,
                                type: 'pawsitive-reviews',
                                position: 6,
                                data,
                            },
                        });
                    },
                    onSuccess: async () => {
                        await queryClient.invalidateQueries({
                            queryKey: ['cms-page', id],
                        });
                        toast.success('Reviews updated');
                    },
                    onError: (error: Error) => {
                        toast.error('Failed to update reviews', {
                            description: error.message,
                        });
                    },
                });

                const saveContactSection = useMutation({
                    mutationFn: async (data: Record<string, any>) => {
                        if (!page) {
                            throw new Error('CMS page not loaded');
                        }

                        if (!contactSection) {
                            return api.mutate(createCmsSectionMutation, {
                                input: {
                                    pageId: page.id,
                                    type: 'contact',
                                    position: 1,
                                    data,
                                },
                            });
                        }

                        return api.mutate(updateCmsSectionMutation, {
                            input: {
                                id: contactSection.id,
                                data: {
                                    ...contactSection.data,
                                    ...data,
                                },
                            },
                        });
                    },
                    onSuccess: async () => {
                        await queryClient.invalidateQueries({
                            queryKey: ['cms-page', id],
                        });
                        toast.success('Contact content updated');
                    },
                    onError: (mutationError: Error) => {
                        toast.error('Failed to update contact content', {
                            description: mutationError.message,
                        });
                    },
                });

                async function saveGenericComponent(section: any, data: Record<string, any>) {
                    await api.mutate(updateCmsSectionMutation, {
                        input: {
                            id: section.id,
                            data,
                        },
                    });
                    await queryClient.invalidateQueries({ queryKey: ['cms-page', id] });
                    toast.success(`${section.type} component updated`);
                }

                const reorderComponents = useMutation({
                    mutationFn: async (sections: any[]) => {
                        await Promise.all(
                            sections.map((section, index) =>
                                api.mutate(updateCmsSectionMutation, {
                                    input: {
                                        id: section.id,
                                        position: index + 1,
                                    },
                                }),
                            ),
                        );
                    },
                    onSuccess: async () => {
                        await queryClient.invalidateQueries({
                            queryKey: ['cms-page', id],
                        });
                        toast.success('Component order updated');
                    },
                    onError: (mutationError: Error) => {
                        toast.error('Failed to reorder components', {
                            description: mutationError.message,
                        });
                    },
                });

                const publishPage = useMutation({
                    mutationFn: async () => {
                        const updates = [];

                        if (!page) {
                            throw new Error('CMS page not loaded');
                        }

                        if (isPoliciesPage) {
                            const policySections = page.sections.filter(section =>
                                POLICY_COMPONENT_TYPES.includes(section.type),
                            );

                            if (policySections.length !== POLICY_COMPONENT_TYPES.length) {
                                throw new Error('Policies page must contain all three policy components');
                            }
                            const contactSection = page.sections.find(
                                section => section.type === CONTACT_DETAILS_COMPONENT_TYPE,
                            );

                            if (!contactSection) {
                                throw new Error('Policies page is missing its Contact Details component');
                            }

                            const policyUpdates = policySections.map(section => {
                                const draft = genericDrafts[section.id] ?? section.data ?? {};
                                const text = (draft.text ?? '').trim();

                                if (!text) {
                                    throw new Error(`${POLICY_COMPONENT_LABELS[section.type]} cannot be empty`);
                                }

                                return { section, data: { ...draft, text, publishedText: text } };
                            });

                            for (const { section, data } of policyUpdates) {
                                await api.mutate(updateCmsSectionMutation, {
                                    input: {
                                        id: section.id,
                                        data,
                                    },
                                });
                            }

                            const contactDraft =
                                genericDrafts[contactSection.id] ?? contactSection.data ?? {};
                            const address = (contactDraft.address ?? '').trim();
                            const mobileNumber = (contactDraft.mobileNumber ?? '').trim();
                            const email = (contactDraft.email ?? '').trim();

                            await api.mutate(updateCmsSectionMutation, {
                                input: {
                                    id: contactSection.id,
                                    data: {
                                        ...contactDraft,
                                        address,
                                        mobileNumber,
                                        email,
                                        publishedAddress: address,
                                        publishedMobileNumber: mobileNumber,
                                        publishedEmail: email,
                                    },
                                },
                            });

                            await api.mutate(updateCmsPageMutation, {
                                input: {
                                    id: page.id,
                                    isPublished: true,
                                },
                            });
                            return;
                        }

                        updates.push(api.mutate(updateCmsPageMutation, {
                            input: {
                                id: page.id,
                                isPublished: true,
                            },
                        }));

                        if (heroSection) {
                            const heroImages = heroSection.data?.images ?? [];
                            if (heroImages.length > 0 && (heroImages.length < 3 || heroImages.length > 5)) {
                                throw new Error('Hero banner must contain between 3 and 5 images');
                            }

                            if (heroImages.length > 0) {
                                updates.push(api.mutate(updateCmsSectionMutation, {
                                    input: {
                                        id: heroSection.id,
                                        data: {
                                        ...heroSection.data,
                                        content: heroContentDrafts,
                                        publishedImages: heroImages.map((image: any) => image.source),
                                        publishedContent: heroContentDrafts,
                                        },
                                    },
                                }));
                            }
                        }

                        if (happyTailsSection) {
                            const videoCount = happyTailsSection.data?.videos?.length ?? 0;
                            if (videoCount < 6 || videoCount > 10) {
                                throw new Error('Happy Tails must contain between 6 and 10 videos');
                            }

                            updates.push(api.mutate(updateCmsSectionMutation, {
                                input: {
                                    id: happyTailsSection.id,
                                    data: {
                                        ...happyTailsSection.data,
                                        publishedVideos: happyTailsSection.data.videos,
                                    },
                                },
                            }));
                        }

                        if (reviewsSection) {
                            if (!reviewDrafts.length) {
                                throw new Error('Add at least one review before publishing');
                            }

                            updates.push(api.mutate(updateCmsSectionMutation, {
                                input: {
                                    id: reviewsSection.id,
                                    data: {
                                        ...reviewsSection.data,
                                        reviews: reviewDrafts,
                                        publishedReviews: reviewDrafts,
                                    },
                                },
                            }));
                        }

                        if (contactSection) {
                            updates.push(api.mutate(updateCmsSectionMutation, {
                                input: {
                                    id: contactSection.id,
                                    data: {
                                        ...contactSection.data,
                                        email: contactEmail,
                                        phone: contactPhone,
                                        publishedEmail: contactEmail,
                                        publishedPhone: contactPhone,
                                        publishedHeroImage: contactSection.data?.heroImage,
                                        publishedLogoImage: contactSection.data?.logoImage,
                                    },
                                },
                            }));
                        }
                        const textSections =
                            page.sections.filter(section => section.type === 'text');

                        for (const section of textSections) {
                            const draft =
                                genericDrafts[section.id] ??
                                section.data ??
                                {};

                            const text = (draft.text ?? '').trim();

                            if (!text) {
                                throw new Error('Text component cannot be empty');
                            }

                            updates.push(
                                api.mutate(updateCmsSectionMutation, {
                                    input: {
                                        id: section.id,
                                        data: {
                                            ...draft,
                                            text,
                                            publishedText: text,
                                        },
                                    },
                                }),
                            );
                        }
                        for (const section of page.sections.filter(item =>
                            POLICY_COMPONENT_TYPES.includes(item.type),
                        )) {
                            const draft = genericDrafts[section.id] ?? section.data ?? {};
                            const text = (draft.text ?? '').trim();

                            if (!text) {
                                throw new Error(`${POLICY_COMPONENT_LABELS[section.type]} cannot be empty`);
                            }

                            updates.push(api.mutate(updateCmsSectionMutation, {
                                input: {
                                    id: section.id,
                                    data: {
                                        ...draft,
                                        text,
                                        publishedText: text,
                                    },
                                },
                            }));
                        }
                        for (const section of productSections) {
                            const draft =
                                genericDrafts[section.id] ??
                                section.data ??
                                {};

                            const selectedProducts =
                                draft.products ?? [];

                            if (selectedProducts.length === 0) {
                                throw new Error(
                                    `${draft.title || 'Products'} must contain at least one product`,
                                );
                            }

                            updates.push(
                                api.mutate(updateCmsSectionMutation, {
                                    input: {
                                        id: section.id,
                                        data: {
                                            ...draft,
                                            publishedTitle:
                                                draft.title ?? 'New Arrivals',
                                                publishedEyebrow: draft.eyebrow ?? 'Fresh from the pack',
                                                publishedDescription:
                                                draft.description ??
                                                'Meet the newest favourites picked for happier, healthier and more playful pets.',
                                            publishedProducts:
                                                selectedProducts,
                                        },
                                    },
                                }),
                            );
                        }

                        const comfortCareSections =
                        page.sections.filter(section => section.type === 'comfort-care');

                        for (const section of comfortCareSections) {
                        const draft =
                            genericDrafts[section.id] ??
                            section.data ??
                            {};

                        updates.push(
                            api.mutate(updateCmsSectionMutation, {
                            input: {
                                id: section.id,
                                data: {
                                ...draft,
                                publishedContent: {
                                    eyebrow: draft.eyebrow ?? '',
                                    title: draft.title ?? '',
                                    titleAccent: draft.titleAccent ?? '',
                                    description: draft.description ?? '',
                                    ctaLabel: draft.ctaLabel ?? '',
                                    ctaLink: draft.ctaLink ?? '',
                                    showcaseLabel: draft.showcaseLabel ?? '',
                                    showcaseTitle: draft.showcaseTitle ?? '',
                                    showcaseTitleAccent: draft.showcaseTitleAccent ?? '',
                                    showcaseDescription: draft.showcaseDescription ?? '',
                                    showcaseLink: draft.showcaseLink ?? '/shop?collection=dog',
                                    showcaseButtonLabel:
                                        draft.showcaseButtonLabel ?? 'Shop dog products',
                                    showcasePoints: draft.showcasePoints ?? [],
                                    visualWords: draft.visualWords ?? [],
                                    showcaseImage: draft.showcaseImage ?? '',
                                    showcaseImageAlt: draft.showcaseImageAlt ?? '',
                                    visualNoteTitle: draft.visualNoteTitle ?? '',
                                    visualNoteDescription: draft.visualNoteDescription ?? '',
                                    messageImage: draft.messageImage ?? '',
                                    messageImageAlt: draft.messageImageAlt ?? '',
                                    messageTitle: draft.messageTitle ?? '',
                                    messageSubtitle: draft.messageSubtitle ?? '',
                                    messageTags: draft.messageTags ?? [],
                                    careItems: draft.careItems ?? [],
                                },
                                },
                            },
                            }),
                        );
                        }
                        const categoryImageSections =
                            page.sections.filter(
                                section => section.type === 'pet-category-images',
                            );

                            for (const section of categoryImageSections) {
                            const draft =
                                genericDrafts[section.id] ?? section.data ?? {};

                            updates.push(
                                api.mutate(updateCmsSectionMutation, {
                                input: {
                                    id: section.id,
                                    data: {
                                    ...draft,
                                    publishedImages: draft.images ?? {},
                                    },
                                },
                                }),
                            );
                            }

                            
                        return Promise.all(updates);
                    },
                    onSuccess: async () => {
                        await queryClient.invalidateQueries({
                            queryKey: ['cms-page', id],
                        });
                        await queryClient.invalidateQueries({
                            queryKey: ['cms-pages'],
                        });
                        toast.success('CMS page published');
                    },
                    onError: (error: Error) => {
                        toast.error('Failed to publish CMS page', {
                            description: error.message,
                        });
                    },
                });

                function moveItem<T>(items: T[], from: number, to: number) {
                    const next = [...items];
                    const [moved] = next.splice(from, 1);
                    next.splice(to, 0, moved);
                    return next;
                }

                function dropComponent(index: number, event: DragEvent<HTMLElement>) {
                    const sourceIndex = Number(event.dataTransfer.getData('text/plain'));
                    const fromIndex = Number.isNaN(sourceIndex)
                        ? draggedComponentIndex
                        : sourceIndex;

                    if (fromIndex === null || fromIndex === index) {
                        setDraggedComponentIndex(null);
                        return;
                    }

                    const orderedSections = [...(page?.sections ?? [])]
                        .sort((first, second) => first.position - second.position);
                    reorderComponents.mutate(moveItem(orderedSections, fromIndex, index));
                    setDraggedComponentIndex(null);
                }

                function getComponentIndex(sectionId: string) {
                    return [...(page?.sections ?? [])]
                        .sort((first, second) => first.position - second.position)
                        .findIndex(section => section.id === sectionId);
                }

                function startComponentDrag(
                    sectionId: string,
                    event: DragEvent<HTMLDivElement>,
                ) {
                    const index = getComponentIndex(sectionId);
                    event.dataTransfer.effectAllowed = 'move';
                    event.dataTransfer.setData('text/plain', String(index));
                    setDraggedComponentIndex(index);
                }

                function allowComponentDrop(event: DragEvent<HTMLDivElement>) {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'move';
                }

                function renderComponentHandle(sectionId: string) {
                    return (
                        <div
                            draggable
                            aria-label="Drag to reorder component"
                            title="Drag to reorder component"
                            onDragStart={event => startComponentDrag(sectionId, event)}
                            onDragEnd={() => setDraggedComponentIndex(null)}
                            className="absolute left-3 top-3 z-10 grid cursor-grab grid-cols-2 gap-1 rounded p-1 active:cursor-grabbing"
                        >
                            {Array.from({ length: 6 }, (_, index) => (
                                <span key={index} className="h-1.5 w-1.5 rounded-full bg-muted-foreground" />
                            ))}
                        </div>
                    );
                }

                function dropItem(
                    type: 'hero' | 'video' | 'review',
                    index: number,
                    event: DragEvent<HTMLDivElement>,
                ) {
                    const sourceIndex = Number(event.dataTransfer.getData('text/plain'));
                    const fromIndex = Number.isNaN(sourceIndex)
                        ? draggedItem?.index
                        : sourceIndex;

                    if (
                        fromIndex === undefined ||
                        !draggedItem ||
                        draggedItem.type !== type ||
                        fromIndex === index
                    ) {
                        setDraggedItem(null);
                        return;
                    }

                    if (type === 'hero') {
                        const images = moveItem(
                            heroSection?.data?.images ?? [],
                            fromIndex,
                            index,
                        );

                        const content = moveItem(
                            heroContentDrafts,
                            fromIndex,
                            index,
                        ) as HeroSlideContent[];

                        setHeroContentDrafts(content);
                        reorderHero.mutate({ images, content });
                        }

                    setDraggedItem(null);
                }

                // NOW returns are safe because all hooks
                // have already executed.

                if (isLoading) {
                    return <p>Loading page...</p>;
                }

                if (error || !page) {
                    return <p>Failed to load CMS page.</p>;
                }

                return (
                    <Page pageId="cms-page-detail">
                        <PageTitle>{page.title}</PageTitle>

                        <PageLayout>
                            <PageBlock column="main" title="Search Engine Optimization">
                                <CmsSeoEditor key={page.id} fields={page.customFields} fallbackTitle={page.title}
                                    save={async customFields => {
                                        await api.mutate(updateCmsPageMutation, { input: { id: page.id, customFields } });
                                        await queryClient.invalidateQueries({ queryKey: ['cms-page', id] });
                                    }} />
                            </PageBlock>
                            <PageBlock
                                column="main"
                                blockId="cms-home-content"
                            >
                                <div className="flex flex-col gap-6">
                                    <div className="order-first flex items-center justify-between gap-4">
                                        <h2 className="text-lg font-medium">
                                            {isReturnExchangePolicyPage ? 'Return & Exchange Policy' : isPoliciesPage ? 'Policies Content' : 'Homepage Content'}
                                        </h2>

                                        <Button
                                            type="button"
                                            onClick={() => publishPage.mutate()}
                                            disabled={publishPage.isPending}
                                        >
                                            {publishPage.isPending ? 'Publishing...' : 'Publish'}
                                        </Button>
                                    </div>

                                    <p className="text-sm text-muted-foreground">
                                        Manage selected {isPoliciesPage || isReturnExchangePolicyPage ? 'policy' : isContactPage ? 'contact page' : 'homepage'} content.
                                    </p>

                                    <div className="order-0 border rounded-lg p-4 space-y-4">
                                        <div className="flex items-center justify-between gap-4">
                                            <div>
                                                <h3 className="font-medium">Page Components</h3>
                                                <p className="text-sm text-muted-foreground">
                                                    Add reusable content components and arrange them on this page.
                                                </p>
                                            </div>
                                            {!isPoliciesPage && (
                                                <Button
                                                    type="button"
                                                    onClick={() => setComponentFormOpen(value => !value)}
                                                >
                                                    {componentFormOpen ? 'Cancel' : 'Add Component'}
                                                </Button>
                                            )}
                                        </div>

                                        {componentFormOpen && (
                                            <div className="flex flex-wrap items-end gap-3 border-t pt-4">
                                                <div className="space-y-2">
                                                    <Label htmlFor="component-type">Component type</Label>
                                                    <select
                                                        id="component-type"
                                                        value={componentType}
                                                        onChange={event => setComponentType(event.target.value)}
                                                        className="border rounded-md px-3 py-2 bg-background"
                                                    >
                                                        <option value="hero">Hero image slider</option>
                                                        <option value="image">Image</option>
                                                        <option value="text">Text</option>
                                                        <option value="pawsitive-reviews">Reviews</option>
                                                        <option value="happy-tails">Videos</option>
                                                        <option value="products">Products</option>
                                                        <option value="pet-category-images">Pet category images</option>
                                                        <option value="comfort-care">Comfort Care</option>
                                                        <option value="contact">Contact details</option>
                                                    </select>
                                                </div>
                                                <Button
                                                    type="button"
                                                    onClick={() => addComponent.mutate()}
                                                    disabled={addComponent.isPending}
                                                >
                                                    {addComponent.isPending ? 'Adding...' : 'Add Component'}
                                                </Button>
                                            </div>
                                        )}

                                        <div className="flex flex-wrap gap-2">
                                            {[...page.sections]
                                                .sort((first, second) => first.position - second.position)
                                                .map((section, index) => (
                                                    <span
                                                        key={section.id}
                                                        draggable
                                                        onDragStart={event => {
                                                            event.dataTransfer.effectAllowed = 'move';
                                                            event.dataTransfer.setData('text/plain', String(index));
                                                            setDraggedComponentIndex(index);
                                                        }}
                                                        onDragOver={event => {
                                                            event.preventDefault();
                                                            event.dataTransfer.dropEffect = 'move';
                                                        }}
                                                        onDrop={event => {
                                                            event.preventDefault();
                                                            dropComponent(index, event);
                                                        }}
                                                        onDragEnd={() => setDraggedComponentIndex(null)}
                                                        className="inline-flex cursor-grab items-center gap-2 rounded-full border px-3 py-1 text-xs active:cursor-grabbing"
                                                    >
                                                        {index + 1}. {POLICIES_PAGE_COMPONENT_LABELS[section.type] ?? section.type}
                                                        {!POLICIES_PAGE_COMPONENT_TYPES.includes(section.type) && <button
                                                            type="button"
                                                            aria-label={`Delete ${section.type} component`}
                                                            className="font-bold text-destructive"
                                                            onClick={() => {
                                                                if (window.confirm(`Delete ${section.type} component?`)) {
                                                                    deleteComponent.mutate(section.id);
                                                                }
                                                            }}
                                                        >
                                                            x
                                                        </button>}
                                                    </span>
                                                ))}
                                        </div>

                                        <div className="space-y-4">
                                            {page.sections
                                                .filter(section =>
                                                    ['image', 'text', 'products', 'comfort-care', 'pet-category-images', ...POLICIES_PAGE_COMPONENT_TYPES].includes(section.type)
                                                    )
                                                .map(section => {
                                                    const draft = genericDrafts[section.id] ?? section.data ?? {};

                                                    return (
                                                        <div key={section.id} className="border rounded-md p-4 space-y-3">
                                                            <h4 className="font-medium">{POLICIES_PAGE_COMPONENT_LABELS[section.type] ?? `${section.type} component`}</h4>
                                                            {(section.type === 'text' || POLICY_COMPONENT_TYPES.includes(section.type)) && (
                                                                <div className="space-y-2">
                                                                    <Label>{POLICY_COMPONENT_TYPES.includes(section.type) ? 'Policy text' : 'Content'}</Label>

                                                                    <Textarea
                                                                        value={draft.text ?? ''}
                                                                        placeholder={POLICY_COMPONENT_TYPES.includes(section.type) ? 'Enter policy text...' : 'Enter page content...'}
                                                                        rows={POLICY_COMPONENT_TYPES.includes(section.type) ? 8 : 20}
                                                                        onChange={event =>
                                                                            setGenericDrafts({
                                                                                ...genericDrafts,
                                                                                [section.id]: {
                                                                                    ...draft,
                                                                                    text: event.target.value,
                                                                                },
                                                                            })
                                                                        }
                                                                    />
                                                                </div>
                                                            )}
                                                            {section.type === CONTACT_DETAILS_COMPONENT_TYPE && (
                                                                <div className="space-y-4">
                                                                    <div className="space-y-2">
                                                                        <Label>Address</Label>
                                                                        <Textarea
                                                                            value={draft.address ?? ''}
                                                                            placeholder="Enter business address"
                                                                            rows={3}
                                                                            onChange={event =>
                                                                                setGenericDrafts({
                                                                                    ...genericDrafts,
                                                                                    [section.id]: {
                                                                                        ...draft,
                                                                                        address: event.target.value,
                                                                                    },
                                                                                })
                                                                            }
                                                                        />
                                                                    </div>
                                                                    <div className="space-y-2">
                                                                        <Label>Mobile number</Label>
                                                                        <Input
                                                                            type="tel"
                                                                            value={draft.mobileNumber ?? ''}
                                                                            placeholder="Enter mobile number"
                                                                            onChange={event =>
                                                                                setGenericDrafts({
                                                                                    ...genericDrafts,
                                                                                    [section.id]: {
                                                                                        ...draft,
                                                                                        mobileNumber: event.target.value,
                                                                                    },
                                                                                })
                                                                            }
                                                                        />
                                                                    </div>
                                                                    <div className="space-y-2">
                                                                        <Label>Email id</Label>
                                                                        <Input
                                                                            type="email"
                                                                            value={draft.email ?? ''}
                                                                            placeholder="Enter email address"
                                                                            onChange={event =>
                                                                                setGenericDrafts({
                                                                                    ...genericDrafts,
                                                                                    [section.id]: {
                                                                                        ...draft,
                                                                                        email: event.target.value,
                                                                                    },
                                                                                })
                                                                            }
                                                                        />
                                                                    </div>
                                                                </div>
                                                            )}
                                                            {section.type === 'products' && (
                                                                <div className="space-y-4">

                                                                    <div className="space-y-2">
                                                                        <Label>Section title</Label>

                                                                        <Input
                                                                            value={draft.title ?? ''}
                                                                            placeholder="New Arrivals"
                                                                            onChange={event =>
                                                                                setGenericDrafts({
                                                                                    ...genericDrafts,
                                                                                    [section.id]: {
                                                                                        ...draft,
                                                                                        title: event.target.value,
                                                                                    },
                                                                                })
                                                                            }
                                                                        />
                                                                    </div>
                                                                    <div className="space-y-2">
                                                                        <Label>Show until (optional)</Label>
                                                                        <Input
                                                                            type="date"
                                                                            value={draft.endDate ?? ''}
                                                                            onChange={event =>
                                                                            setGenericDrafts({
                                                                                ...genericDrafts,
                                                                                [section.id]: {
                                                                                ...draft,
                                                                                endDate: event.target.value,
                                                                                },
                                                                            })
                                                                            }
                                                                        />
                                                                        </div>
                                                                    <div className="space-y-2">
                                                                        <Label>Section eyebrow</Label>
                                                                        <Input
                                                                            value={draft.eyebrow ?? ''}
                                                                            placeholder="Fresh from the pack"
                                                                            onChange={event =>
                                                                            setGenericDrafts({
                                                                                ...genericDrafts,
                                                                                [section.id]: {
                                                                                ...draft,
                                                                                eyebrow: event.target.value,
                                                                                },
                                                                            })
                                                                            }
                                                                        />
                                                                        </div>

                                                                        <div className="space-y-2">
                                                                        <Label>Section description</Label>
                                                                        <Textarea
                                                                            value={draft.description ?? ''}
                                                                            placeholder="Meet the newest favourites..."
                                                                            onChange={event =>
                                                                            setGenericDrafts({
                                                                                ...genericDrafts,
                                                                                [section.id]: {
                                                                                ...draft,
                                                                                description: event.target.value,
                                                                                },
                                                                            })
                                                                            }
                                                                        />
                                                                        </div>

                                                                    <div className="space-y-2">
                                                                        <Label>Select Products</Label>

                                                                        {productsLoading ? (
                                                                            <p className="text-sm text-muted-foreground">
                                                                                Loading products...
                                                                            </p>
                                                                        ) : (
                                                                            <div className="grid gap-3 md:grid-cols-2">

                                                                                {availableProducts.map(product => {
                                                                                    const selected =
                                                                                        (draft.products ?? []).includes(product.id);

                                                                                    return (
                                                                                        <label
                                                                                            key={product.id}
                                                                                            className={`flex cursor-pointer items-center gap-3 rounded-md border p-3 ${selected ? 'bg-muted' : ''
                                                                                                }`}
                                                                                        >
                                                                                            <input
                                                                                                type="checkbox"
                                                                                                checked={selected}
                                                                                                onChange={() => {
                                                                                                    const current =
                                                                                                        draft.products ?? [];

                                                                                                    let products = current;

                                                                                                    if (selected) {
                                                                                                        products = current.filter(
                                                                                                            (productId: string) =>
                                                                                                                productId !== product.id
                                                                                                        );
                                                                                                    } else {
                                                                                                        if (current.length >= 16) {
                                                                                                            toast.error('Maximum 8 products can be selected');
                                                                                                            return;
                                                                                                        }

                                                                                                        products = [...current, product.id];
                                                                                                    }

                                                                                                    setGenericDrafts({
                                                                                                        ...genericDrafts,
                                                                                                        [section.id]: {
                                                                                                            ...draft,
                                                                                                            products,
                                                                                                        },
                                                                                                    });
                                                                                                }}
                                                                                            />

                                                                                            {product.featuredAsset?.preview && (
                                                                                                <img
                                                                                                    src={product.featuredAsset.preview}
                                                                                                    alt={product.name}
                                                                                                    className="h-14 w-14 rounded-md object-cover"
                                                                                                />
                                                                                            )}

                                                                                            <div>
                                                                                                <p className="font-medium">
                                                                                                    {product.name}
                                                                                                </p>

                                                                                                <p className="text-xs text-muted-foreground">
                                                                                                    ID: {product.id}
                                                                                                </p>
                                                                                            </div>
                                                                                        </label>
                                                                                    );
                                                                                })}

                                                                            </div>
                                                                        )}
                                                                    </div>

                                                                    <p className="text-sm font-medium">
                                                                        {(draft.products ?? []).length} products selected
                                                                    </p>

                                                                </div>
                                                            )}
                                                            {section.type === 'comfort-care' && (
                                                                <div className="space-y-4">
                                                                    {[
                                                                    ['eyebrow', 'Eyebrow'],
                                                                    ['title', 'Title'],
                                                                    ['titleAccent', 'Title accent'],
                                                                    ['description', 'Description'],
                                                                    ['ctaLabel', 'Button label'],
                                                                    ['ctaLink', 'Button link'],
                                                                    ['showcaseLabel', 'Showcase label'],
                                                                    ['showcaseTitle', 'Showcase title'],
                                                                    ['showcaseTitleAccent', 'Showcase title accent'],
                                                                    ['showcaseDescription', 'Showcase description'],
                                                                    ['showcaseLink', 'Showcase link'],
                                                                    ['showcaseButtonLabel', 'Showcase button text'],
                                                                    ['showcaseImage', 'Showcase image URL/path'],
                                                                    ['showcaseImageAlt', 'Showcase image alt text'],
                                                                    ['visualNoteTitle', 'Visual note title'],
                                                                    ['visualNoteDescription', 'Visual note description'],
                                                                    ['messageImage', 'Bottom image URL/path'],
                                                                    ['messageImageAlt', 'Bottom image alt text'],
                                                                    ['messageTitle', 'Bottom message title'],
                                                                    ['messageSubtitle', 'Bottom message subtitle'],
                                                                    ].map(([field, label]) => (
                                                                    <div key={field} className="space-y-2">
                                                                        <Label>{label}</Label>
                                                                        <Input
                                                                        value={draft[field] ?? ''}
                                                                        onChange={event =>
                                                                            setGenericDrafts({
                                                                            ...genericDrafts,
                                                                            [section.id]: {
                                                                                ...draft,
                                                                                [field]: event.target.value,
                                                                            },
                                                                            })
                                                                        }
                                                                        />
                                                                    </div>
                                                                    ))}


                                                                    <div className="space-y-3">
                                                                        <h4 className="font-medium">Showcase points</h4>

                                                                        {(draft.showcasePoints ?? [
                                                                            { title: 'Carefully selected', description: 'Products made for pets' },
                                                                            { title: 'Made with care', description: 'For happier companions' },
                                                                        ]).map((point: any, index: number) => (
                                                                            <div key={index} className="space-y-2 rounded-md border p-3">
                                                                            <Label>Point {index + 1}</Label>

                                                                            {(['title', 'description'] as const).map(field => (
                                                                                <Input
                                                                                key={field}
                                                                                aria-label={`Point ${index + 1} ${field}`}
                                                                                placeholder={field}
                                                                                value={point[field] ?? ''}
                                                                                onChange={event => {
                                                                                    const showcasePoints = [
                                                                                    ...(draft.showcasePoints ?? [
                                                                                        { title: 'Carefully selected', description: 'Products made for pets' },
                                                                                        { title: 'Made with care', description: 'For happier companions' },
                                                                                    ]),
                                                                                    ];
                                                                                    showcasePoints[index] = {
                                                                                    ...showcasePoints[index],
                                                                                    [field]: event.target.value,
                                                                                    };

                                                                                    setGenericDrafts({
                                                                                    ...genericDrafts,
                                                                                    [section.id]: { ...draft, showcasePoints },
                                                                                    });
                                                                                }}
                                                                                />
                                                                            ))}
                                                                            </div>
                                                                        ))}
                                                                    </div>

                                                                        <div className="space-y-2">
                                                                        <Label>Visual words (one per line)</Label>
                                                                        <Textarea
                                                                            value={(draft.visualWords ?? ['Healthy', 'Happy', 'Loved']).join('\n')}
                                                                            onChange={event =>
                                                                            setGenericDrafts({
                                                                                ...genericDrafts,
                                                                                [section.id]: {
                                                                                ...draft,
                                                                                visualWords: event.target.value.split('\n'),
                                                                                },
                                                                            })
                                                                            }
                                                                        />
                                                                        </div>

                                                                        <div className="space-y-2">
                                                                        <Label>Message tags (one per line)</Label>
                                                                        <Textarea
                                                                            value={(
                                                                            draft.messageTags ?? [
                                                                                'Premium quality',
                                                                                'Pet friendly',
                                                                                'Everyday essentials',
                                                                            ]
                                                                            ).join('\n')}
                                                                            onChange={event =>
                                                                            setGenericDrafts({
                                                                                ...genericDrafts,
                                                                                [section.id]: {
                                                                                ...draft,
                                                                                messageTags: event.target.value.split('\n'),
                                                                                },
                                                                            })
                                                                            }
                                                                        />
                                                                        </div>
                                                                    <h4 className="font-medium">Care cards</h4>

                                                                        {(draft.careItems ?? []).map((item: any, itemIndex: number) => (
                                                                            <div
                                                                                key={itemIndex}
                                                                                className="space-y-3 rounded-md border p-3"
                                                                            >
                                                                                <p className="font-medium">Card {itemIndex + 1}</p>

                                                                                {(['title', 'description', 'image', 'buttonLabel'] as const).map(field => (
                                                                                    <div key={field} className="space-y-1">
                                                                                        <Label>
                                                                                            {field === 'image'
                                                                                                ? 'Image URL/path'
                                                                                                : field === 'buttonLabel'
                                                                                                ? 'Button text'
                                                                                                : field}
                                                                                        </Label>

                                                                                        <Input
                                                                                            value={item[field] ?? ''}
                                                                                            onChange={event => {
                                                                                                const careItems = [...(draft.careItems ?? [])];

                                                                                                careItems[itemIndex] = {
                                                                                                    ...careItems[itemIndex],
                                                                                                    [field]: event.target.value,
                                                                                                };

                                                                                                setGenericDrafts(current => ({
                                                                                                    ...current,
                                                                                                    [section.id]: {
                                                                                                        ...draft,
                                                                                                        careItems,
                                                                                                    },
                                                                                                }));
                                                                                            }}
                                                                                        />
                                                                                    </div>
                                                                                ))}

                                                                                <div className="space-y-1">
                                                                                    <Label>Collection slug</Label>

                                                                                    <Input
                                                                                        placeholder="dog-grooming"
                                                                                        value={item.collectionSlug ?? ''}
                                                                                        onChange={event => {
                                                                                            const careItems = [...(draft.careItems ?? [])];

                                                                                            careItems[itemIndex] = {
                                                                                                ...careItems[itemIndex],
                                                                                                collectionSlug: event.target.value.trim(),
                                                                                            };

                                                                                            setGenericDrafts(current => ({
                                                                                                ...current,
                                                                                                [section.id]: {
                                                                                                    ...draft,
                                                                                                    careItems,
                                                                                                },
                                                                                            }));
                                                                                        }}
                                                                                    />
                                                                                </div>
                                                                            </div>
                                                                        ))}
                                                                </div>
                                                            )}
                                                            {section.type === 'pet-category-images' && (
                                                                <div className="grid gap-4 md:grid-cols-2">
                                                                    {[
                                                                    { code: 'dog', label: 'Dog' },
                                                                    { code: 'cat', label: 'Cat' },
                                                                    { code: 'bird', label: 'Bird' },
                                                                    { code: 'fish', label: 'Fish' },
                                                                    { code: 'hamster-guinea-pig-turtle-rabbit', label: 'Hamster / Guinea Pig / Turtle / Rabbit' },
                                                                    { code: 'horse', label: 'Horse' },
                                                                    ].map(({ code, label }) => {
                                                                    const images = draft.images ?? {};
                                                                    const legacyCodes = code === 'hamster-guinea-pig-turtle-rabbit'
                                                                        ? ['hamster', 'guinea-pig', 'guinea pig', 'turtle', 'rabbit']
                                                                        : [];
                                                                    const image = Object.prototype.hasOwnProperty.call(images, code)
                                                                        ? images[code]
                                                                        : legacyCodes.map(key => images[key]).find(asset => asset?.source || asset?.preview);
                                                                    const preview = image?.preview || image?.source;

                                                                    return (
                                                                        <div key={code} className="space-y-2 rounded-md border p-3">
                                                                        <Label>{label}</Label>

                                                                        {preview && (
                                                                            <img
                                                                            src={preview}
                                                                            alt={label}
                                                                            className="h-24 w-32 rounded border object-cover"
                                                                            />
                                                                        )}

                                                                        <Button
                                                                            type="button"
                                                                            onClick={() => {
                                                                            setComponentImageId(section.id);
                                                                            setCategoryImageCode(code);
                                                                            setAssetPickerMode('category-image');
                                                                            setAssetPickerOpen(true);
                                                                            }}
                                                                        >
                                                                            {preview ? 'Change image' : 'Select image'}
                                                                        </Button>
                                                                        {image && (
                                                                            <Button
                                                                                type="button"
                                                                                variant="destructive"
                                                                                onClick={async () => {
                                                                                    const currentDraft =
                                                                                        genericDrafts[section.id] ?? section.data ?? {};

                                                                                    const updatedImages: Record<string, any> = {
                                                                                        ...(currentDraft.images ?? {}),
                                                                                    };

                                                                                    delete updatedImages[code];
                                                                                    for (const legacyCode of legacyCodes) {
                                                                                        delete updatedImages[legacyCode];
                                                                                    }

                                                                                    const nextData = {
                                                                                        ...currentDraft,
                                                                                        images: updatedImages,
                                                                                    };

                                                                                    setGenericDrafts(current => ({
                                                                                        ...current,
                                                                                        [section.id]: nextData,
                                                                                    }));

                                                                                    await saveGenericComponent(section, nextData);
                                                                                }}
                                                                            >
                                                                                Remove image
                                                                            </Button>
                                                                        )}
                                                                        </div>
                                                                    );
                                                                    })}
                                                                </div>
                                                            )}
                                                            <Button
                                                                type="button"
                                                                onClick={() => saveGenericComponent(section, draft)}
                                                            >
                                                                Save {section.type}
                                                            </Button>
                                                        </div>
                                                    );
                                                })}
                                        </div>
                                    </div>

                                    {heroSection && (
                                        <div
                                            onDragOver={allowComponentDrop}
                                            onDrop={event => dropComponent(getComponentIndex(heroSection.id), event)}
                                            className="relative border rounded-lg p-4 space-y-4"
                                            style={{ order: heroSection?.position ?? 1 }}
                                        >
                                            {renderComponentHandle(heroSection.id)}
                                            <div>
                                                <h3 className="ml-8 font-medium">
                                                    Hero Banner
                                                </h3>

                                                <p className="text-sm text-muted-foreground">
                                                    Change the main homepage banner images. Select 3 to 5 images for the automatic hero slider, then drag to reorder.
                                                </p>
                                            </div>

                                            <p className="text-sm font-medium">
                                                {heroSection?.data?.images?.length ?? 0} / 5 images selected
                                            </p>

                                            {(heroSection?.data?.images?.length || heroSection?.data?.bannerPreview) && (
                                                <div className="grid grid-cols-3 gap-3 max-w-[800px]">
                                                    {(heroSection.data.images ?? [{ preview: heroSection.data.bannerPreview }]).map((image: any, index: number) => (
                                                        <div
                                                            key={image.assetId || image.preview}
                                                            draggable
                                                            onDragStart={event => {
                                                                event.dataTransfer.effectAllowed = 'move';
                                                                event.dataTransfer.setData('text/plain', String(index));
                                                                setDraggedItem({ type: 'hero', index });
                                                            }}
                                                            onDragOver={event => {
                                                                event.preventDefault();
                                                                event.dataTransfer.dropEffect = 'move';
                                                            }}
                                                            onDragEnter={event => event.preventDefault()}
                                                            onDrop={event => {
                                                                event.preventDefault();
                                                                dropItem('hero', index, event);
                                                            }}
                                                            onDragEnd={() => setDraggedItem(null)}
                                                            className="cursor-grab active:cursor-grabbing"
                                                        >
                                                            <img
                                                                src={image.preview}
                                                                alt="Hero banner"
                                                                className="aspect-video w-full rounded-md border object-cover"
                                                            />
                                                        </div>
                                                    ))}
                                                </div>
                                            )}

                                            {!heroSection && (
                                                <p className="text-sm text-muted-foreground">
                                                    No CMS hero banner set yet.
                                                    The frontend will use its
                                                    default image.
                                                </p>
                                            )}

                                            <div className="space-y-4">
                                                {(heroSection.data.images ?? []).map((image: any, index: number) => {
                                                    const copy =
                                                    heroContentDrafts[index] ??
                                                    DEFAULT_HERO_CONTENT[index % DEFAULT_HERO_CONTENT.length]!;

                                                    return (
                                                    <div key={image.assetId || index} className="space-y-3 rounded-md border p-4">
                                                        <h4 className="font-medium">Banner {index + 1} text</h4>

                                                        <div>
                                                        <Label>Badge</Label>
                                                        <Input
                                                            value={copy.badge}
                                                            onChange={event => updateHeroContent(index, 'badge', event.target.value)}
                                                        />
                                                        </div>

                                                        <div>
                                                        <Label>Title</Label>
                                                        <Input
                                                            value={copy.title}
                                                            onChange={event => updateHeroContent(index, 'title', event.target.value)}
                                                        />
                                                        </div>

                                                        <div>
                                                        <Label>Subtitle</Label>
                                                        <Textarea
                                                            value={copy.subtitle}
                                                            onChange={event => updateHeroContent(index, 'subtitle', event.target.value)}
                                                        />
                                                        </div>

                                                        <div>
                                                        <Label>Link</Label>
                                                        <Input
                                                            value={copy.link}
                                                            onChange={event => updateHeroContent(index, 'link', event.target.value)}
                                                        />
                                                        </div>
                                                    </div>
                                                    );
                                                })}
                                            </div>

                                            <Button
                                                type="button"
                                                onClick={() => {
                                                    setAssetPickerMode('hero');
                                                    setAssetPickerOpen(true);
                                                }}
                                            >
                                                {heroSection ? 'Change Banners' : 'Select Banners'}
                                            </Button>

                                        </div>
                                    )}
                                    {happyTailsSection && (
                                        <div
                                            onDragOver={allowComponentDrop}
                                            onDrop={event => dropComponent(getComponentIndex(happyTailsSection.id), event)}
                                            className="relative border rounded-lg p-6 space-y-5 min-h-[520px]"
                                            style={{ order: happyTailsSection?.position ?? 1 }}
                                        >
                                            {renderComponentHandle(happyTailsSection.id)}
                                            <div>
                                                <h3 className="ml-8 font-medium">
                                                    Happy Tails Videos
                                                </h3>
                                                <p className="text-sm text-muted-foreground">
                                                    Select 6 to 10 video assets, then drag them into the order they should appear on the homepage.
                                                </p>
                                                <p className="text-sm font-medium mt-2">
                                                    {happyTailsSection?.data?.videos?.length ?? 0} / 10 videos selected
                                                </p>
                                            </div>

                                            {happyTailsSection?.data?.videos?.length ? (
                                                <div className="grid grid-cols-2 md:grid-cols-3 gap-5">
                                                    {happyTailsSection.data.videos.map((video: any, index: number) => (
                                                        <div
                                                            key={video.assetId || video.video || video.thumb}
                                                            draggable
                                                            onDragStart={event => {
                                                                event.dataTransfer.effectAllowed = 'move';
                                                                event.dataTransfer.setData('text/plain', String(index));
                                                                setDraggedItem({ type: 'video', index });
                                                            }}
                                                            onDragOver={event => {
                                                                event.preventDefault();
                                                                event.dataTransfer.dropEffect = 'move';
                                                            }}
                                                            onDragEnter={event => event.preventDefault()}
                                                            onDrop={event => {
                                                                event.preventDefault();
                                                                dropItem('video', index, event);
                                                            }}
                                                            onDragEnd={() => setDraggedItem(null)}
                                                            className="relative aspect-[3/4] cursor-grab overflow-hidden rounded-md border bg-muted active:cursor-grabbing"
                                                        >
                                                            <video
                                                                src={video.video}
                                                                poster={video.thumb || undefined}
                                                                muted
                                                                autoPlay
                                                                loop
                                                                playsInline
                                                                preload="auto"
                                                                aria-label={video.title}
                                                                className="h-full w-full object-cover"
                                                            />
                                                            <span className="absolute bottom-2 left-2 rounded bg-black/70 px-2 py-1 text-xs text-white">
                                                                {video.title}
                                                            </span>
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : (
                                                <p className="text-sm text-muted-foreground">
                                                    No CMS videos set yet. The frontend will use its default videos.
                                                </p>
                                            )}

                                            <div className="flex items-center gap-3">
                                                <Button
                                                    type="button"
                                                    onClick={() => {
                                                        setAssetPickerMode('happy-tails');
                                                        setAssetPickerOpen(true);
                                                    }}
                                                >
                                                    {happyTailsSection ? 'Change Videos' : 'Select Videos'}
                                                </Button>
                                            </div>
                                        </div>
                                    )}

                                    {reviewsSection && (
                                        <div
                                            onDragOver={allowComponentDrop}
                                            onDrop={event => dropComponent(getComponentIndex(reviewsSection.id), event)}
                                            className="relative border rounded-lg p-6 space-y-5"
                                            style={{ order: reviewsSection?.position ?? 1 }}
                                        >
                                            {renderComponentHandle(reviewsSection.id)}
                                            <div className="flex items-center justify-between gap-4">
                                                <div>
                                                    <h3 className="ml-8 font-medium">
                                                        Pawsitive Reviews
                                                    </h3>
                                                    <p className="text-sm text-muted-foreground">
                                                        Manage reviewer names, review text, ratings, and drag to reorder.
                                                    </p>
                                                </div>
                                                <Button
                                                    type="button"
                                                    onClick={() => setReviewDrafts([...reviewDrafts, { name: '', text: '', rating: 5 }])}
                                                >
                                                    Add Review
                                                </Button>
                                            </div>

                                            <div className="space-y-4">
                                                {reviewDrafts.map((review, index) => (
                                                    <div
                                                        key={index}
                                                        draggable
                                                        onDragStart={event => {
                                                            event.dataTransfer.effectAllowed = 'move';
                                                            event.dataTransfer.setData('text/plain', String(index));
                                                            setDraggedItem({ type: 'review', index });
                                                        }}
                                                        onDragOver={event => {
                                                            event.preventDefault();
                                                            event.dataTransfer.dropEffect = 'move';
                                                        }}
                                                        onDragEnter={event => event.preventDefault()}
                                                        onDrop={event => {
                                                            event.preventDefault();
                                                            dropItem('review', index, event);
                                                        }}
                                                        onDragEnd={() => setDraggedItem(null)}
                                                        className="grid cursor-grab gap-3 border rounded-md p-4 active:cursor-grabbing md:grid-cols-[1fr_2fr_140px_auto]"
                                                    >
                                                        <Input
                                                            value={review.name}
                                                            placeholder="Reviewer name"
                                                            onChange={event => {
                                                                const next = [...reviewDrafts];
                                                                next[index] = { ...next[index], name: event.target.value };
                                                                setReviewDrafts(next);
                                                            }}
                                                        />
                                                        <Input
                                                            value={review.text}
                                                            placeholder="Review"
                                                            onChange={event => {
                                                                const next = [...reviewDrafts];
                                                                next[index] = { ...next[index], text: event.target.value };
                                                                setReviewDrafts(next);
                                                            }}
                                                        />
                                                        <select
                                                            value={review.rating}
                                                            aria-label={`Rating for review ${index + 1}`}
                                                            className="border rounded-md px-3 py-2 bg-background"
                                                            onChange={event => {
                                                                const next = [...reviewDrafts];
                                                                next[index] = { ...next[index], rating: Number(event.target.value) };
                                                                setReviewDrafts(next);
                                                            }}
                                                        >
                                                            {Array.from({ length: 11 }, (_, ratingIndex) => ratingIndex / 2).map(rating => (
                                                                <option key={rating} value={rating}>{rating} stars</option>
                                                            ))}
                                                        </select>
                                                        <Button
                                                            type="button"
                                                            onClick={() => setReviewDrafts(reviewDrafts.filter((_, reviewIndex) => reviewIndex !== index))}
                                                        >
                                                            Remove
                                                        </Button>
                                                    </div>
                                                ))}
                                            </div>

                                            <Button
                                                type="button"
                                                onClick={() => saveReviews.mutate()}
                                                disabled={saveReviews.isPending}
                                            >
                                                {saveReviews.isPending ? 'Saving...' : 'Save Reviews'}
                                            </Button>
                                        </div>
                                    )}

                                    {isContactPage && contactSection && (
                                        <div
                                            onDragOver={allowComponentDrop}
                                            onDrop={event => dropComponent(getComponentIndex(contactSection.id), event)}
                                            className="relative border rounded-lg p-6 space-y-5"
                                            style={{ order: contactSection?.position ?? 1 }}
                                        >
                                            {renderComponentHandle(contactSection.id)}
                                            <div>
                                                <h3 className="ml-8 font-medium">Contact Page</h3>
                                                <p className="text-sm text-muted-foreground">
                                                    Manage the contact hero image, logo, email address, and phone number.
                                                </p>
                                            </div>

                                            <div className="grid gap-4 md:grid-cols-2">
                                                <div className="space-y-2">
                                                    <Label htmlFor="contact-email">Contact email</Label>
                                                    <Input
                                                        id="contact-email"
                                                        type="email"
                                                        value={contactEmail}
                                                        placeholder="hello@petsupright.com"
                                                        onChange={event => setContactEmail(event.target.value)}
                                                    />
                                                </div>
                                                <div className="space-y-2">
                                                    <Label htmlFor="contact-phone">Contact number</Label>
                                                    <Input
                                                        id="contact-phone"
                                                        type="tel"
                                                        value={contactPhone}
                                                        placeholder="+91 98765 43210"
                                                        onChange={event => setContactPhone(event.target.value)}
                                                    />
                                                </div>
                                            </div>

                                            <div className="grid gap-4 md:grid-cols-2">
                                                <div className="space-y-3">
                                                    <p className="text-sm font-medium">Hero image</p>
                                                    {contactSection?.data?.heroPreview && (
                                                        <img
                                                            src={contactSection.data.heroPreview}
                                                            alt="Contact hero"
                                                            className="aspect-[2/1] w-full rounded-md border object-cover"
                                                        />
                                                    )}
                                                    <Button
                                                        type="button"
                                                        onClick={() => {
                                                            setAssetPickerMode('contact-hero');
                                                            setAssetPickerOpen(true);
                                                        }}
                                                    >
                                                        {contactSection?.data?.heroImage ? 'Change Hero Image' : 'Select Hero Image'}
                                                    </Button>
                                                </div>
                                                <div className="space-y-3">
                                                    <p className="text-sm font-medium">Logo</p>
                                                    {contactSection?.data?.logoPreview && (
                                                        <img
                                                            src={contactSection.data.logoPreview}
                                                            alt="Contact logo"
                                                            className="aspect-square w-40 rounded-md border object-contain"
                                                        />
                                                    )}
                                                    <Button
                                                        type="button"
                                                        onClick={() => {
                                                            setAssetPickerMode('contact-logo');
                                                            setAssetPickerOpen(true);
                                                        }}
                                                    >
                                                        {contactSection?.data?.logoImage ? 'Change Logo' : 'Select Logo'}
                                                    </Button>
                                                </div>
                                            </div>

                                            <Button
                                                type="button"
                                                onClick={() => saveContactSection.mutate({
                                                    email: contactEmail,
                                                    phone: contactPhone,
                                                })}
                                                disabled={saveContactSection.isPending}
                                            >
                                                {saveContactSection.isPending ? 'Saving...' : 'Save Contact Details'}
                                            </Button>
                                        </div>
                                    )}
                                </div>

                                <AssetPickerDialog
                                    open={assetPickerOpen}
                                    onClose={() =>
                                        setAssetPickerOpen(false)
                                    }
                                    multiSelect={assetPickerMode === 'hero' || assetPickerMode === 'happy-tails'}
                                    title={
                                        assetPickerMode === 'happy-tails'
                                            ? 'Select Happy Tails Videos'
                                            : assetPickerMode === 'contact-hero'
                                                ? 'Select Contact Hero Image'
                                                : assetPickerMode === 'contact-logo'
                                                    ? 'Select Contact Logo'
                                                    : assetPickerMode === 'component-image'
                                                        ? 'Select Component Image'
                                                        : assetPickerMode === 'category-image'
                                                            ? `Select ${categoryImageCode ?? 'Pet Category'} Image`
                                                            : 'Select Hero Banner'
                                    }
                                    
                                    onSelect={assets => {
                                    if (!assets[0]) return;

                                    if (assetPickerMode === 'hero') {
                                        saveHero.mutate(assets);
                                    } else if (assetPickerMode === 'contact-hero') {
                                        saveContactSection.mutate({
                                        heroImage: assets[0].source,
                                        heroPreview: assets[0].preview,
                                        heroAssetId: assets[0].id,
                                        });
                                    } else if (assetPickerMode === 'contact-logo') {
                                        saveContactSection.mutate({
                                        logoImage: assets[0].source,
                                        logoPreview: assets[0].preview,
                                        logoAssetId: assets[0].id,
                                        });
                                    } else if (
                                        assetPickerMode === 'component-image' &&
                                        componentImageId
                                    ) {
                                        const section = page?.sections.find(
                                        item => item.id === componentImageId,
                                        );

                                        if (section) {
                                        const data = {
                                            ...section.data,
                                            image: assets[0].source,
                                            preview: assets[0].preview,
                                            assetId: assets[0].id,
                                        };

                                        setGenericDrafts({
                                            ...genericDrafts,
                                            [section.id]: data,
                                        });

                                        saveGenericComponent(section, data);
                                        }
                                    } else if (
                                        assetPickerMode === 'category-image' &&
                                        componentImageId &&
                                        categoryImageCode
                                    ) {
                                        const section = page?.sections.find(
                                        item => item.id === componentImageId,
                                        );

                                        if (section) {
                                        const draft =
                                            genericDrafts[section.id] ?? section.data ?? {};

                                        const images = {
                                            ...(draft.images ?? {}),
                                            [categoryImageCode]: {
                                            source: assets[0].source,
                                            preview: assets[0].preview,
                                            assetId: assets[0].id,
                                            },
                                        };

                                        const nextData = { ...draft, images };

                                        setGenericDrafts({
                                            ...genericDrafts,
                                            [section.id]: nextData,
                                        });

                                        saveGenericComponent(section, nextData);
                                        }
                                    } else if (assetPickerMode === 'happy-tails') {
                                        saveHappyTails.mutate(assets);
                                    }

                                    setAssetPickerOpen(false);
                                    }}
                                />
                            </PageBlock>
                        </PageLayout>
                    </Page>
                );
            },
        },
    ],

    pageBlocks: [],
    navSections: [],
    actionBarItems: [],
    alerts: [],
    widgets: [],
    customFormComponents: {},
    dataTables: [],
    detailForms: [],
    login: {},
    historyEntries: [],
});
